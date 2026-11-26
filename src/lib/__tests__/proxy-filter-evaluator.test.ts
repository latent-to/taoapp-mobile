import { hexToU8a, stringToU8a, u8aConcat } from '@polkadot/util';
import { blake2AsHex } from '@polkadot/util-crypto';
import type { TransactionMethod } from '@/src/types/wallet';
import {
    derivativeAccount,
    findProxy,
    isSuperset,
    judgeDispatch,
    strictAmountLimit,
    typeAllows,
    type EvaluationContext,
} from '../proxy-filter-evaluator';
import type { ProxyFilterTable } from '../proxy-filters';
import type { ProxyRelation, PublicKeyHex } from '../proxy-relations';
import type { CallStructure } from '../subtensor-call-decoder';
import type { ColdkeySwapState } from '../chain-guards';
import { deriveMultisigAddress, derivePureAddress } from '../wallet-recovery';
import { publicKeyOf } from '../proxy-relations';
import {
    allCalls,
    contextOf,
    filterTable,
    key,
    proxyTypeByName,
    read,
    relation,
} from './fixtures/proxy-test-kit';

const t479 = filterTable('479');
const t478 = filterTable('478');
const TYPES = t479.types.map(type => type.name);

const REAL = key('real');
const DELEGATE = key('delegate');
const OUTER = key('outer');
const OTHER = key('other');

const bare = (pallet: string, palletIndex: number, call: string, callIndex: number) =>
    ({ pallet, palletIndex, call, callIndex, args: [] }) as CallStructure;

const remark: TransactionMethod = {
    moduleName: 'System',
    callName: 'remark',
    args: { remark: '0x01' },
};
const addStake: TransactionMethod = {
    moduleName: 'SubtensorModule',
    callName: 'add_stake',
    args: { hotkey: OTHER, netuid: '1', amount_staked: '1000' },
};
const transfer = (value: string): TransactionMethod => ({
    moduleName: 'Balances',
    callName: 'transfer_keep_alive',
    args: { dest: OTHER, value },
});
const proxy = (real: PublicKeyHex, type: string | null, call: TransactionMethod) =>
    ({
        moduleName: 'Proxy',
        callName: 'proxy',
        args: { real, force_proxy_type: type, call },
    }) as TransactionMethod;
const batch = (callName: string, calls: TransactionMethod[]): TransactionMethod => ({
    moduleName: 'Utility',
    callName,
    args: { calls },
});

const ctxWith = (
    proxies: Record<PublicKeyHex, ProxyRelation[]>,
    extra: Partial<EvaluationContext> = {}
): EvaluationContext => contextOf(proxies, extra);

describe('typeAllows: one type against every call of the 479 runtime', () => {
    const calls = allCalls();

    it('reads all 312 calls of the runtime, every table entry among them under its own index', () => {
        expect(calls).toHaveLength(312);
        for (const type of t479.types) {
            if (type.mode.kind !== 'allow') continue;
            for (const entry of type.mode.calls) {
                const known = calls.find(
                    call => call.pallet === entry.pallet && call.call === entry.call
                );
                expect(known).toEqual({
                    pallet: entry.pallet,
                    palletIndex: entry.palletIndex,
                    call: entry.call,
                    callIndex: entry.callIndex,
                });
            }
        }
    });

    it.each(t479.types.map(type => [type.name, type] as const))(
        '%s allows exactly its table entries and nothing else',
        (_name, type) => {
            for (const call of calls) {
                const verdict = typeAllows(
                    type,
                    bare(call.pallet, call.palletIndex, call.call, call.callIndex)
                );
                if (type.deprecated) {
                    expect(verdict).toEqual({
                        allowed: false,
                        reason: 'deprecated-type',
                        at: call.call,
                    });
                    continue;
                }
                if (type.mode.kind === 'allow-all') {
                    expect(verdict.allowed).toBe(true);
                    continue;
                }
                const entry = type.mode.calls.find(
                    candidate =>
                        candidate.palletIndex === call.palletIndex &&
                        candidate.callIndex === call.callIndex
                );
                if (!entry) {
                    expect(verdict).toMatchObject({ allowed: false, reason: 'filtered' });
                } else if (entry.constraint) {
                    // A bare call carries no argument to check: never read as allowed.
                    expect(verdict).toMatchObject({ allowed: false, reason: 'unknown-argument' });
                } else {
                    expect(verdict.allowed).toBe(true);
                }
            }
        }
    );

    it('allows as many calls per type as the live runtime lists (479)', () => {
        const allowed = (name: string) => {
            const type = proxyTypeByName(t479, name)!;
            return calls.filter(call => {
                const entry =
                    type.mode.kind === 'allow'
                        ? type.mode.calls.find(
                              candidate =>
                                  candidate.palletIndex === call.palletIndex &&
                                  candidate.callIndex === call.callIndex
                          )
                        : undefined;
                return entry !== undefined;
            }).length;
        };
        expect(
            Object.fromEntries(
                [
                    'Owner',
                    'NonCritical',
                    'NonTransfer',
                    'NonFungible',
                    'Staking',
                    'Registration',
                    'Transfer',
                    'SmallTransfer',
                    'ChildKeys',
                    'SudoUncheckedSetCode',
                    'SwapHotkey',
                    'SubnetLeaseBeneficiary',
                    'RootClaim',
                    'BasketTrading',
                ].map(name => [name, allowed(name)])
            )
        ).toEqual({
            Owner: 45,
            NonCritical: 275,
            NonTransfer: 254,
            NonFungible: 225,
            Staking: 14,
            Registration: 4,
            Transfer: 5,
            SmallTransfer: 4,
            ChildKeys: 2,
            SudoUncheckedSetCode: 1,
            SwapHotkey: 2,
            SubnetLeaseBeneficiary: 46,
            RootClaim: 2,
            BasketTrading: 2,
        });
    });

    it('478 → 479: the three broad types gain set_reject_staking_hotkey_growth, nothing else moves', () => {
        const names = (table: ProxyFilterTable, type: string) => {
            const mode = proxyTypeByName(table, type)!.mode;
            return mode.kind === 'allow'
                ? mode.calls.map(call => `${call.pallet}.${call.call}`)
                : [];
        };
        for (const type of TYPES) {
            const before = names(t478, type);
            const after = names(t479, type);
            const gained = after.filter(name => !before.includes(name));
            expect(before.filter(name => !after.includes(name))).toEqual([]);
            expect(gained).toEqual(
                ['NonCritical', 'NonTransfer', 'NonFungible'].includes(type)
                    ? ['SubtensorModule.set_reject_staking_hotkey_growth']
                    : []
            );
        }
    });

    it('a call whose index matches but whose name does not is refused, never allowed', () => {
        const staking = proxyTypeByName(t479, 'Staking')!;
        const entry = staking.mode.kind === 'allow' ? staking.mode.calls[0] : null;
        const verdict = typeAllows(
            staking,
            bare(entry!.pallet, entry!.palletIndex, 'renamed', entry!.callIndex)
        );
        expect(verdict).toMatchObject({ allowed: false, reason: 'unknown-call' });
    });
});

describe('ParamLessThan: strictly below the limit, exact in BigInt', () => {
    const small = proxyTypeByName(t479, 'SmallTransfer')!;

    it.each([
        ['0', true],
        ['499999999', true],
        ['500000000', false],
        ['500000001', false],
        ['18446744073709551615', false],
    ])('a transfer of %s rao: allowed %s', (value, allowed) => {
        expect(typeAllows(small, read(transfer(value))).allowed).toBe(allowed);
    });

    it('is the limit a route through SmallTransfer keeps a transfer under', () => {
        const call = read(transfer('1'));
        expect(strictAmountLimit(t479, ['SmallTransfer'], call)).toBe(500_000_000n);
        expect(strictAmountLimit(t479, ['Transfer'], call)).toBeNull();
        expect(strictAmountLimit(t479, ['Any'], call)).toBeNull();
        expect(strictAmountLimit(t479, ['Transfer', 'SmallTransfer'], call)).toBe(500_000_000n);
        expect(strictAmountLimit(t479, [], call)).toBeNull();
    });

    it('names its limit when it refuses, so the review can say it (§7.9.4)', () => {
        expect(typeAllows(small, read(transfer('500000000')))).toMatchObject({
            allowed: false,
            reason: 'filtered',
            limit: 500_000_000n,
        });
    });

    it('applies to the stake transfer by its own alpha parameter', () => {
        const transferStake = (alpha: string): TransactionMethod => ({
            moduleName: 'SubtensorModule',
            callName: 'transfer_stake',
            args: {
                destination_coldkey: OTHER,
                hotkey: OTHER,
                origin_netuid: '1',
                destination_netuid: '1',
                alpha_amount: alpha,
            },
        });
        expect(typeAllows(small, read(transferStake('499999999'))).allowed).toBe(true);
        expect(typeAllows(small, read(transferStake('500000000')))).toMatchObject({
            allowed: false,
            limitUnit: 'alpha',
        });
        expect(typeAllows(small, read(transfer('500000000')))).toMatchObject({ limitUnit: 'tao' });
    });

    it('transfer_all has no amount to bound, so SmallTransfer does not list it', () => {
        const all: TransactionMethod = {
            moduleName: 'Balances',
            callName: 'transfer_all',
            args: { dest: OTHER, keep_alive: true },
        };
        expect(typeAllows(small, read(all))).toMatchObject({ allowed: false, reason: 'filtered' });
        expect(typeAllows(proxyTypeByName(t479, 'Transfer')!, read(all)).allowed).toBe(true);
    });
});

describe('NestedCallMustBe: sudo_unchecked_weight only around System.set_code', () => {
    const setCode = proxyTypeByName(t479, 'SudoUncheckedSetCode')!;
    const sudo = (call: TransactionMethod): TransactionMethod => ({
        moduleName: 'Sudo',
        callName: 'sudo_unchecked_weight',
        args: { call, weight: { ref_time: '1', proof_size: '1' } },
    });

    it('allows set_code and refuses anything else inside', () => {
        const code: TransactionMethod = {
            moduleName: 'System',
            callName: 'set_code',
            args: { code: '0x00' },
        };
        expect(typeAllows(setCode, read(sudo(code))).allowed).toBe(true);
        expect(typeAllows(setCode, read(sudo(remark)))).toMatchObject({
            allowed: false,
            reason: 'filtered',
            at: 'System.remark',
        });
    });

    it('looks only at the immediate call: set_code inside a batch inside sudo is refused', () => {
        const code: TransactionMethod = {
            moduleName: 'System',
            callName: 'set_code',
            args: { code: '0x00' },
        };
        expect(typeAllows(setCode, read(sudo(batch('batch', [code])))).allowed).toBe(false);
    });
});

describe('is_superset (runtime/src/proxy_filters/mod.rs at v482)', () => {
    /** The 479 table's 19 types and the two 482 added. */
    const TYPES_482 = [...TYPES, 'Validate', 'Weights'];
    /** The source's positive list, restated: what NonTransfer may grant besides itself. */
    const NON_TRANSFER_GRANTS = [
        'Owner',
        'Senate',
        'NonFungible',
        'Triumvirate',
        'Governance',
        'Staking',
        'Registration',
        'RootWeights',
        'ChildKeys',
        'SwapHotkey',
        'SubnetLeaseBeneficiary',
        'RootClaim',
        'Validate',
        'Weights',
    ];
    const expected = (holder: string, other: string) =>
        holder === other ||
        holder === 'Any' ||
        (holder === 'NonTransfer' && NON_TRANSFER_GRANTS.includes(other)) ||
        (holder === 'Transfer' && other === 'SmallTransfer') ||
        (holder === 'Validate' && other === 'Weights');

    it('holds for exactly the source pairs, over all 21 × 21', () => {
        expect(TYPES_482).toHaveLength(21);
        for (const holder of TYPES_482) {
            for (const other of TYPES_482) {
                expect([holder, other, isSuperset(holder, other)]).toEqual([
                    holder,
                    other,
                    expected(holder, other),
                ]);
            }
        }
    });

    it('NonTransfer grants Validate and Weights; Validate grants Weights, not the reverse', () => {
        expect(isSuperset('NonTransfer', 'Validate')).toBe(true);
        expect(isSuperset('NonTransfer', 'Weights')).toBe(true);
        expect(isSuperset('Validate', 'Weights')).toBe(true);
        expect(isSuperset('Weights', 'Validate')).toBe(false);
        expect(isSuperset('NonCritical', 'Validate')).toBe(false);
    });

    it('NonTransfer cannot grant SudoUncheckedSetCode, Transfer or Any', () => {
        expect(isSuperset('NonTransfer', 'SudoUncheckedSetCode')).toBe(false);
        expect(isSuperset('NonTransfer', 'Transfer')).toBe(false);
        expect(isSuperset('NonTransfer', 'Any')).toBe(false);
    });

    it('applies the same rules on every runtime: a later change answers on chain', () => {
        expect(isSuperset('NonTransfer', 'Staking')).toBe(true);
        expect(isSuperset('Transfer', 'SmallTransfer')).toBe(true);
        expect(isSuperset('Staking', 'Staking')).toBe(true);
        expect(isSuperset('Any', 'Transfer')).toBe(true);
    });
});

describe("do_proxy's special arms, for a delegate of every type", () => {
    const addProxy = (type: string): TransactionMethod => ({
        moduleName: 'Proxy',
        callName: 'add_proxy',
        args: { delegate: OTHER, proxy_type: type, delay: 0 },
    });
    const removeProxy = (type: string): TransactionMethod => ({
        moduleName: 'Proxy',
        callName: 'remove_proxy',
        args: { delegate: OTHER, proxy_type: type, delay: 0 },
    });
    // REAL already makes OTHER its proxy of `granted`, so the removal finds what it removes.
    const viaProxy = (type: string, call: TransactionMethod, real = REAL, granted?: string) =>
        judgeDispatch(
            read(proxy(real, type, call)),
            DELEGATE,
            ctxWith({
                [real]: [relation(DELEGATE, type), ...(granted ? [relation(OTHER, granted)] : [])],
            })
        );
    const listed = (type: string, call: string) => {
        const mode = proxyTypeByName(t479, type)!.mode;
        return (
            mode.kind === 'allow-all' ||
            mode.calls.some(entry => entry.pallet === 'Proxy' && entry.call === call)
        );
    };

    it('add_proxy / remove_proxy: only types the delegate holds, and only if its type lists the call', () => {
        for (const holder of TYPES) {
            for (const granted of TYPES) {
                const deprecated = proxyTypeByName(t479, holder)!.deprecated;
                for (const [make, call] of [
                    [addProxy, 'add_proxy'],
                    [removeProxy, 'remove_proxy'],
                ] as const) {
                    const verdict = viaProxy(
                        holder,
                        make(granted),
                        REAL,
                        call === 'remove_proxy' ? granted : undefined
                    );
                    const allowed =
                        !deprecated && isSuperset(holder, granted) && listed(holder, call);
                    expect([holder, granted, call, verdict.allowed]).toEqual([
                        holder,
                        granted,
                        call,
                        allowed,
                    ]);
                    if (!deprecated && !isSuperset(holder, granted)) {
                        expect(verdict).toMatchObject({ reason: 'superset' });
                    }
                }
            }
        }
    });

    it('remove_proxies and kill_pure: Any only, even where the type lists them', () => {
        const killPure: TransactionMethod = {
            moduleName: 'Proxy',
            callName: 'kill_pure',
            args: { spawner: OTHER, proxy_type: 'Any', index: 0, height: 1, ext_index: 1 },
        };
        // The real is the very pure those parameters created: only it may kill itself.
        const pure = publicKeyOf(
            derivePureAddress({
                spawner: OTHER,
                proxyTypeIndex: 0,
                index: 0,
                height: 1,
                extIndex: 1,
            })
        );
        const removeAll: TransactionMethod = {
            moduleName: 'Proxy',
            callName: 'remove_proxies',
            args: {},
        };
        for (const type of TYPES) {
            for (const call of [killPure, removeAll]) {
                const verdict = viaProxy(type, call, pure);
                expect([type, call.callName, verdict.allowed]).toEqual([
                    type,
                    call.callName,
                    type === 'Any',
                ]);
            }
        }
        expect(viaProxy('NonCritical', removeAll)).toMatchObject({ reason: 'any-only' });
    });

    it('set_real_pays_fee: enabling is Any only; disabling follows the type filter', () => {
        const consent = (paysFee: boolean): TransactionMethod => ({
            moduleName: 'Proxy',
            callName: 'set_real_pays_fee',
            args: { delegate: DELEGATE, pays_fee: paysFee },
        });
        for (const type of TYPES) {
            expect([type, viaProxy(type, consent(true)).allowed]).toEqual([type, type === 'Any']);
            expect([type, viaProxy(type, consent(false)).allowed]).toEqual([
                type,
                !proxyTypeByName(t479, type)!.deprecated && listed(type, 'set_real_pays_fee'),
            ]);
        }
    });
});

describe('judgeDispatch: relations and the inherited filter stack', () => {
    it('a delay-0 Staking delegate may stake and may not transfer', () => {
        const ctx = ctxWith({ [REAL]: [relation(DELEGATE, 'Staking')] });
        expect(judgeDispatch(read(proxy(REAL, 'Staking', addStake)), DELEGATE, ctx)).toEqual({
            allowed: true,
        });
        expect(judgeDispatch(read(proxy(REAL, 'Staking', transfer('1'))), DELEGATE, ctx)).toEqual({
            allowed: false,
            reason: 'filtered',
            at: 'Proxy.proxy › Balances.transfer_keep_alive',
        });
    });

    it('a stranger, or the wrong forced type, is not a proxy', () => {
        const ctx = ctxWith({ [REAL]: [relation(DELEGATE, 'Staking')] });
        expect(judgeDispatch(read(proxy(REAL, 'Staking', addStake)), OTHER, ctx)).toMatchObject({
            reason: 'not-a-proxy',
        });
        expect(judgeDispatch(read(proxy(REAL, 'Any', addStake)), DELEGATE, ctx)).toMatchObject({
            reason: 'not-a-proxy',
        });
    });

    it('an unforced proxy uses the lowest type index, then the shortest delay (find_proxy)', () => {
        // In storage order: by delegate, then type index, then delay.
        const ctx = ctxWith({
            [REAL]: [
                relation(DELEGATE, 'NonTransfer', 0),
                relation(DELEGATE, 'NonTransfer', 10),
                relation(DELEGATE, 'Staking', 0),
            ],
        });
        expect(findProxy(ctx, REAL, DELEGATE, null)).toMatchObject({
            type: { name: 'NonTransfer' },
            delay: 0,
        });
        expect(findProxy(ctx, REAL, DELEGATE, 'Staking')).toMatchObject({
            type: { name: 'Staking' },
            delay: 0,
        });
        expect(judgeDispatch(read(proxy(REAL, null, remark)), DELEGATE, ctx).allowed).toBe(true);
    });

    it('a delayed relation cannot be used directly', () => {
        const ctx = ctxWith({ [REAL]: [relation(DELEGATE, 'Any', 5)] });
        expect(judgeDispatch(read(proxy(REAL, 'Any', remark)), DELEGATE, ctx)).toMatchObject({
            reason: 'unannounced',
        });
    });

    it('a deprecated relation allows nothing', () => {
        const ctx = ctxWith({ [REAL]: [relation(DELEGATE, 'Senate')] });
        expect(judgeDispatch(read(proxy(REAL, 'Senate', remark)), DELEGATE, ctx)).toMatchObject({
            reason: 'deprecated-type',
        });
    });

    it('proxy of a proxy: the outer type must allow the inner proxy call, and both filter the leaf call', () => {
        // OUTER is NonTransfer for DELEGATE, DELEGATE is Staking for REAL.
        const ctx = ctxWith({
            [REAL]: [relation(DELEGATE, 'Staking')],
            [DELEGATE]: [relation(OUTER, 'NonTransfer')],
        });
        const nested = (call: TransactionMethod) =>
            judgeDispatch(
                read(proxy(DELEGATE, 'NonTransfer', proxy(REAL, 'Staking', call))),
                OUTER,
                ctx
            );
        expect(nested(addStake)).toEqual({ allowed: true });
        expect(nested(transfer('1'))).toMatchObject({ reason: 'filtered' });

        // Swapped: an Any delegate under a Transfer one — Transfer does not list Proxy.proxy.
        const swapped = ctxWith({
            [REAL]: [relation(DELEGATE, 'Any')],
            [DELEGATE]: [relation(OUTER, 'Transfer')],
        });
        expect(
            judgeDispatch(
                read(proxy(DELEGATE, 'Transfer', proxy(REAL, 'Any', transfer('1')))),
                OUTER,
                swapped
            )
        ).toEqual({ allowed: false, reason: 'filtered', at: 'Proxy.proxy › Proxy.proxy' });
    });

    it('the inherited filter of an outer NonTransfer still bars a transfer an inner Any would allow', () => {
        const ctx = ctxWith({
            [REAL]: [relation(DELEGATE, 'Any')],
            [DELEGATE]: [relation(OUTER, 'NonTransfer')],
        });
        expect(
            judgeDispatch(
                read(proxy(DELEGATE, 'NonTransfer', proxy(REAL, 'Any', transfer('1')))),
                OUTER,
                ctx
            )
        ).toMatchObject({ allowed: false, reason: 'filtered' });
    });
});

describe('judgeDispatch: utility, base filter, multisig and announcements', () => {
    it('judges every batch item under the same origin and filters', () => {
        const ctx = ctxWith({ [REAL]: [relation(DELEGATE, 'NonTransfer')] });
        expect(
            judgeDispatch(
                read(proxy(REAL, 'NonTransfer', batch('batch_all', [addStake, remark]))),
                DELEGATE,
                ctx
            ).allowed
        ).toBe(true);
        expect(
            judgeDispatch(
                read(proxy(REAL, 'NonTransfer', batch('batch', [addStake, transfer('1')]))),
                DELEGATE,
                ctx
            )
        ).toMatchObject({ reason: 'filtered' });
    });

    it('refuses a batch inside a batch, at any depth (NoNestingCallFilter)', () => {
        const nested = batch('force_batch', [batch('batch', [remark])]);
        expect(judgeDispatch(read(nested), OTHER, ctxWith({}))).toMatchObject({
            reason: 'nested-batch',
        });
        const ctx = ctxWith({ [REAL]: [relation(DELEGATE, 'Any')] });
        expect(judgeDispatch(read(proxy(REAL, 'Any', nested)), DELEGATE, ctx)).toMatchObject({
            reason: 'nested-batch',
        });
    });

    it('refuses the Root-only utility calls under a signed origin', () => {
        const withWeight: TransactionMethod = {
            moduleName: 'Utility',
            callName: 'with_weight',
            args: { call: remark, weight: { ref_time: '1', proof_size: '1' } },
        };
        expect(judgeDispatch(read(withWeight), OTHER, ctxWith({}))).toMatchObject({
            reason: 'root-only',
        });
    });

    it('as_derivative keeps the filters and moves the origin to the derived account', () => {
        const derived = derivativeAccount(REAL, 3);
        const ctx = ctxWith({
            [REAL]: [relation(DELEGATE, 'NonTransfer')],
            [derived]: [relation(REAL, 'Any')],
        });
        const asDerivative = (call: TransactionMethod): TransactionMethod => ({
            moduleName: 'Utility',
            callName: 'as_derivative',
            args: { index: 3, call },
        });
        // The derived account's own Any proxy would allow a transfer; the inherited NonTransfer does not.
        expect(
            judgeDispatch(
                read(proxy(REAL, 'NonTransfer', asDerivative(proxy(derived, 'Any', remark)))),
                DELEGATE,
                ctx
            ).allowed
        ).toBe(false);
        expect(
            judgeDispatch(read(proxy(REAL, 'NonTransfer', asDerivative(addStake))), DELEGATE, ctx)
                .allowed
        ).toBe(true);
    });

    it('derives the utility derivative account as the pallet does: LE u16 index, blake2_256', () => {
        const who = '0xd43593c715fdd31c61141abd04a99fd6822c8558854ccde39a5684e7a56da27d';
        const expected = (index: number) =>
            blake2AsHex(
                u8aConcat(
                    stringToU8a('modlpy/utilisuba'),
                    hexToU8a(who),
                    new Uint8Array([index & 0xff, index >> 8])
                ),
                256
            );
        for (const index of [0, 1, 255, 256, 65535]) {
            expect(derivativeAccount(who, index)).toBe(expected(index));
        }
    });

    it('if_else must pass on both branches', () => {
        const ifElse = (
            main: TransactionMethod,
            fallback: TransactionMethod
        ): TransactionMethod => ({
            moduleName: 'Utility',
            callName: 'if_else',
            args: { main, fallback },
        });
        const ctx = ctxWith({ [REAL]: [relation(DELEGATE, 'NonTransfer')] });
        expect(
            judgeDispatch(read(proxy(REAL, 'NonTransfer', ifElse(addStake, remark))), DELEGATE, ctx)
                .allowed
        ).toBe(true);
        expect(
            judgeDispatch(
                read(proxy(REAL, 'NonTransfer', ifElse(addStake, transfer('1')))),
                DELEGATE,
                ctx
            ).allowed
        ).toBe(false);
    });

    it('safe mode lets Multisig through and stops Proxy and everything off its whitelist', () => {
        const ctx = ctxWith({ [REAL]: [relation(DELEGATE, 'Any')] }, { safeMode: true });
        expect(judgeDispatch(read(proxy(REAL, 'Any', remark)), DELEGATE, ctx)).toMatchObject({
            reason: 'safe-mode',
        });
        expect(judgeDispatch(read(addStake), DELEGATE, ctx)).toMatchObject({
            reason: 'safe-mode',
        });
        expect(judgeDispatch(read(remark), DELEGATE, ctx).allowed).toBe(true);
        const multi: TransactionMethod = {
            moduleName: 'Multisig',
            callName: 'as_multi_threshold_1',
            args: { other_signatories: [OTHER], call: remark },
        };
        expect(judgeDispatch(read(multi), DELEGATE, ctx).allowed).toBe(true);
    });

    it('a multisig hop starts a fresh origin: the filters before it do not reach past it', () => {
        const signatories = [DELEGATE, OTHER].sort();
        const multisig = publicKeyOf(deriveMultisigAddress(signatories, 2));
        // The multisig is a Staking delegate of REAL; DELEGATE reaches the multisig as an Any delegate of nobody.
        const ctx = ctxWith({ [REAL]: [relation(multisig, 'Staking')] });
        const open = (call: TransactionMethod): TransactionMethod => ({
            moduleName: 'Multisig',
            callName: 'as_multi',
            args: {
                threshold: 2,
                other_signatories: [OTHER],
                maybe_timepoint: null,
                call,
                max_weight: { ref_time: '0', proof_size: '0' },
            },
        });
        expect(judgeDispatch(read(open(proxy(REAL, 'Staking', addStake))), DELEGATE, ctx)).toEqual({
            allowed: true,
        });
        expect(
            judgeDispatch(read(open(proxy(REAL, 'Staking', transfer('1')))), DELEGATE, ctx)
        ).toMatchObject({ reason: 'filtered' });
        // A different threshold is a different multisig: not REAL's delegate.
        const wrong: TransactionMethod = {
            moduleName: 'Multisig',
            callName: 'as_multi_threshold_1',
            args: { other_signatories: [OTHER], call: proxy(REAL, 'Staking', addStake) },
        };
        expect(judgeDispatch(read(wrong), DELEGATE, ctx)).toMatchObject({
            reason: 'not-a-proxy',
        });
    });

    it('a NonCritical delegate cannot open a multisig for its real: Multisig is under Any only', () => {
        const ctx = ctxWith({ [REAL]: [relation(DELEGATE, 'NonCritical')] });
        const multi: TransactionMethod = {
            moduleName: 'Multisig',
            callName: 'as_multi_threshold_1',
            args: { other_signatories: [OTHER], call: remark },
        };
        expect(judgeDispatch(read(proxy(REAL, 'NonCritical', multi)), DELEGATE, ctx)).toMatchObject(
            { reason: 'filtered' }
        );
    });

    it('proxy_announced: the relation filter only, and only once announced and mature', () => {
        const announced = (call: TransactionMethod): TransactionMethod => ({
            moduleName: 'Proxy',
            callName: 'proxy_announced',
            args: { delegate: DELEGATE, real: REAL, force_proxy_type: 'Staking', call },
        });
        const proxies = { [REAL]: [relation(DELEGATE, 'Staking', 7)] };
        const seen: CallStructure[] = [];
        const mature = ctxWith(proxies, {
            announcedAndMature: (real, delegate, call, delay) => {
                seen.push(call);
                expect(delay).toBe(7);
                return real === REAL && delegate === DELEGATE;
            },
        });
        // Anyone may execute: the executor's own origin carries no filter.
        expect(judgeDispatch(read(announced(addStake)), OTHER, mature)).toEqual({
            allowed: true,
        });
        expect(seen[0]).toMatchObject({ pallet: 'SubtensorModule', call: 'add_stake' });
        expect(judgeDispatch(read(announced(transfer('1'))), OTHER, mature)).toMatchObject({
            reason: 'filtered',
        });
        expect(judgeDispatch(read(announced(addStake)), OTHER, ctxWith(proxies))).toMatchObject({
            reason: 'unannounced',
        });
    });
});

describe('judgeDispatch: what the pallets themselves check (doubt review)', () => {
    const asMulti = (threshold: number, others: PublicKeyHex[]): TransactionMethod => ({
        moduleName: 'Multisig',
        callName: 'as_multi',
        args: {
            threshold,
            other_signatories: others,
            maybe_timepoint: null,
            call: remark,
            max_weight: { ref_time: '0', proof_size: '0' },
        },
    });
    const ctx = () => ctxWith({ [REAL]: [relation(DELEGATE, 'Any')] });

    it('batch_all bans another batch_all anywhere below it, through a proxy or a derivative', () => {
        const inner = batch('batch_all', [remark]);
        expect(
            judgeDispatch(read(batch('batch_all', [proxy(REAL, 'Any', inner)])), DELEGATE, ctx())
        ).toMatchObject({ allowed: false, reason: 'nested-batch' });
        const derived: TransactionMethod = {
            moduleName: 'Utility',
            callName: 'as_derivative',
            args: { index: 0, call: inner },
        };
        expect(judgeDispatch(read(batch('batch_all', [derived])), DELEGATE, ctx())).toMatchObject({
            reason: 'nested-batch',
        });
        // batch adds no such filter, and batch_all bans only batch_all.
        expect(
            judgeDispatch(read(batch('batch', [proxy(REAL, 'Any', inner)])), DELEGATE, ctx())
                .allowed
        ).toBe(true);
        expect(
            judgeDispatch(
                read(batch('batch_all', [proxy(REAL, 'Any', batch('batch', [remark]))])),
                DELEGATE,
                ctx()
            ).allowed
        ).toBe(true);
    });

    it('as_multi: the pallet’s own checks on threshold and signatories', () => {
        const [low, high] = [key('sig low'), key('sig high')].sort();
        const judge = (call: TransactionMethod) => judgeDispatch(read(call), OTHER, ctx());
        expect(judge(asMulti(2, [low, high])).allowed).toBe(true);
        expect(judge(asMulti(1, [low]))).toMatchObject({ reason: 'invalid-call' });
        expect(judge(asMulti(2, []))).toMatchObject({ reason: 'invalid-call' });
        expect(judge(asMulti(2, [high, low]))).toMatchObject({ reason: 'invalid-call' });
        expect(judge(asMulti(2, [low, low]))).toMatchObject({ reason: 'invalid-call' });
        expect(judge(asMulti(2, [OTHER]))).toMatchObject({ reason: 'invalid-call' });
        const one: TransactionMethod = {
            moduleName: 'Multisig',
            callName: 'as_multi_threshold_1',
            args: { other_signatories: [], call: remark },
        };
        expect(judge(one)).toMatchObject({ reason: 'invalid-call' });
    });

    it('as_multi: fewer other signatories than MaxSignatories, and no more', () => {
        const others = (count: number) =>
            Array.from({ length: count }, (_, at) => key(`signatory ${at}`)).sort();
        const judge = (count: number) =>
            judgeDispatch(read(asMulti(2, others(count))), OTHER, ctx());
        expect(judge(99).allowed).toBe(true);
        expect(judge(100)).toMatchObject({ reason: 'invalid-call' });
    });

    it('a Sudo call, or a call wrapped in something it does not open, is refused', () => {
        const sudo: TransactionMethod = {
            moduleName: 'Sudo',
            callName: 'sudo',
            args: { call: remark },
        };
        expect(judgeDispatch(read(sudo), OTHER, ctx())).toMatchObject({ reason: 'root-only' });
        const scheduled: TransactionMethod = {
            moduleName: 'Scheduler',
            callName: 'schedule_after',
            args: { after: 10, maybe_periodic: null, priority: 0, call: remark },
        };
        expect(judgeDispatch(read(scheduled), OTHER, ctx())).toMatchObject({
            reason: 'unknown-call',
        });
    });

    it('announce: only a delegate of that real, and only with the real read', () => {
        const announce: TransactionMethod = {
            moduleName: 'Proxy',
            callName: 'announce',
            args: { real: REAL, call_hash: `0x${'12'.repeat(32)}` },
        };
        expect(judgeDispatch(read(announce), DELEGATE, ctx()).allowed).toBe(true);
        expect(judgeDispatch(read(announce), OTHER, ctx())).toMatchObject({
            reason: 'not-a-proxy',
        });
        expect(judgeDispatch(read(announce), DELEGATE, ctxWith({}))).toMatchObject({
            reason: 'state-unknown',
        });
    });

    it('set_real_pays_fee, add_proxy, remove_proxy and kill_pure: the relations they name', () => {
        const as = (call: TransactionMethod) => judgeDispatch(read(call), REAL, ctx());
        expect(
            as({
                moduleName: 'Proxy',
                callName: 'set_real_pays_fee',
                args: { delegate: OTHER, pays_fee: true },
            })
        ).toMatchObject({ reason: 'not-a-proxy' });
        const add = (delegate: PublicKeyHex, type = 'Staking'): TransactionMethod => ({
            moduleName: 'Proxy',
            callName: 'add_proxy',
            args: { delegate, proxy_type: type, delay: 0 },
        });
        expect(as(add(OTHER)).allowed).toBe(true);
        expect(as(add(REAL))).toMatchObject({ reason: 'invalid-call' });
        expect(as(add(DELEGATE, 'Any'))).toMatchObject({ reason: 'invalid-call' });
        expect(
            as({
                moduleName: 'Proxy',
                callName: 'remove_proxy',
                args: { delegate: OTHER, proxy_type: 'Staking', delay: 0 },
            })
        ).toMatchObject({ reason: 'invalid-call' });
        expect(
            as({
                moduleName: 'Proxy',
                callName: 'kill_pure',
                args: { spawner: OTHER, proxy_type: 'Any', index: 0, height: 1, ext_index: 1 },
            })
        ).toMatchObject({ reason: 'invalid-call' });
        // An origin whose relations were not read cannot be checked: refused.
        expect(judgeDispatch(read(add(DELEGATE)), OTHER, ctx())).toMatchObject({
            reason: 'state-unknown',
        });
    });

    it('find_proxy takes the first stored relation whatever its type: an unknown one refuses', () => {
        const odd = ctxWith({
            [REAL]: [relation(DELEGATE, 'Mystery', 5), relation(DELEGATE, 'Staking', 0)],
        });
        expect(judgeDispatch(read(proxy(REAL, null, addStake)), DELEGATE, odd)).toMatchObject({
            reason: 'unknown-type',
        });
        expect(judgeDispatch(read(proxy(REAL, 'Staking', addStake)), DELEGATE, odd).allowed).toBe(
            true
        );
    });

    it('a coldkey swap on any dispatching account: announced lets only the swap through, disputed nothing', () => {
        const swapCtx = (state: 'announced' | 'disputed' | undefined) =>
            ctxWith(
                { [REAL]: [relation(DELEGATE, 'Any')] },
                { coldkeySwap: account => (account === REAL ? state : 'none') }
            );
        const dispute: TransactionMethod = {
            moduleName: 'SubtensorModule',
            callName: 'dispute_coldkey_swap',
            args: {},
        };
        expect(
            judgeDispatch(read(proxy(REAL, 'Any', addStake)), DELEGATE, swapCtx('announced'))
        ).toMatchObject({ reason: 'coldkey-swap', at: 'Proxy.proxy › SubtensorModule.add_stake' });
        expect(
            judgeDispatch(read(proxy(REAL, 'Any', dispute)), DELEGATE, swapCtx('announced')).allowed
        ).toBe(true);
        expect(
            judgeDispatch(read(proxy(REAL, 'Any', dispute)), DELEGATE, swapCtx('disputed'))
        ).toMatchObject({ reason: 'coldkey-swap' });
        expect(
            judgeDispatch(read(proxy(REAL, 'Any', addStake)), DELEGATE, swapCtx(undefined))
        ).toMatchObject({ reason: 'state-unknown' });
    });

    it('proxy_announced runs under the executor’s own filters too', () => {
        const announced: TransactionMethod = {
            moduleName: 'Proxy',
            callName: 'proxy_announced',
            args: { delegate: DELEGATE, real: REAL, force_proxy_type: 'Any', call: transfer('1') },
        };
        const stacked = ctxWith(
            {
                [REAL]: [relation(DELEGATE, 'Any', 3)],
                [OTHER]: [relation(OUTER, 'NonTransfer')],
            },
            { announcedAndMature: () => true }
        );
        expect(
            judgeDispatch(read(proxy(OTHER, 'NonTransfer', announced)), OUTER, stacked)
        ).toMatchObject({
            reason: 'filtered',
            at: 'Proxy.proxy › Proxy.proxy_announced › Balances.transfer_keep_alive',
        });
    });

    it('safe mode reaches the call a multisig dispatches', () => {
        const multi: TransactionMethod = {
            moduleName: 'Multisig',
            callName: 'as_multi_threshold_1',
            args: { other_signatories: [OTHER], call: addStake },
        };
        expect(judgeDispatch(read(multi), DELEGATE, ctxWith({}, { safeMode: true }))).toMatchObject(
            { reason: 'safe-mode', at: 'Multisig.as_multi_threshold_1 › SubtensorModule.add_stake' }
        );
    });

    it('a call listed twice by a type passes when either listing allows it', () => {
        const small = proxyTypeByName(t479, 'SmallTransfer')!;
        const entries = small.mode.kind === 'allow' ? small.mode.calls : [];
        const bounded = entries.find(entry => entry.call === 'transfer_keep_alive')!;
        const twice = {
            ...small,
            mode: { kind: 'allow' as const, calls: [bounded, { ...bounded, constraint: null }] },
        };
        expect(typeAllows(twice, read(transfer('900000000'))).allowed).toBe(true);
        expect(typeAllows(small, read(transfer('900000000'))).allowed).toBe(false);
    });

    it('takes the signer in any spelling', () => {
        const ctx2 = ctxWith({ [REAL]: [relation(DELEGATE, 'Staking')] });
        expect(
            judgeDispatch(
                read(proxy(REAL, 'Staking', addStake)),
                DELEGATE.toUpperCase().replace('0X', '0x'),
                ctx2
            ).allowed
        ).toBe(true);
    });
});

describe('judgeDispatch: one transaction moves the state on (doubt review, cycle 2)', () => {
    const add = (delegate: PublicKeyHex, type = 'Staking'): TransactionMethod => ({
        moduleName: 'Proxy',
        callName: 'add_proxy',
        args: { delegate, proxy_type: type, delay: 0 },
    });
    const removeOne = (delegate: PublicKeyHex, type = 'Any'): TransactionMethod => ({
        moduleName: 'Proxy',
        callName: 'remove_proxy',
        args: { delegate, proxy_type: type, delay: 0 },
    });
    const own = () => ctxWith({ [REAL]: [relation(DELEGATE, 'Any')], [OTHER]: [] });
    const asReal = (call: TransactionMethod) => judgeDispatch(read(call), REAL, own());

    it('a batch item sees the relations the items before it added or removed', () => {
        expect(asReal(batch('batch_all', [add(OTHER), add(OTHER)]))).toMatchObject({
            reason: 'invalid-call',
        });
        expect(
            asReal(batch('batch_all', [removeOne(DELEGATE), removeOne(DELEGATE)]))
        ).toMatchObject({
            reason: 'invalid-call',
        });
        expect(
            asReal(
                batch('batch_all', [
                    { moduleName: 'Proxy', callName: 'remove_proxies', args: {} },
                    {
                        moduleName: 'Proxy',
                        callName: 'set_real_pays_fee',
                        args: { delegate: DELEGATE, pays_fee: false },
                    },
                ])
            )
        ).toMatchObject({ reason: 'not-a-proxy' });
        // Add before remove, the rotation §10.4 asks for.
        expect(asReal(batch('batch_all', [add(OTHER, 'Any'), removeOne(DELEGATE)])).allowed).toBe(
            true
        );
    });

    it('a batch through a proxy sees the relations its earlier items added', () => {
        // REAL makes OTHER its Staking proxy, then (as OTHER's real) nothing else is needed:
        // OTHER's own batch item acting through the new relation is judged on the new list.
        const ctx = ctxWith({ [REAL]: [], [OTHER]: [] });
        const viaNew = batch('batch_all', [add(OTHER)]);
        expect(judgeDispatch(read(viaNew), REAL, ctx).allowed).toBe(true);
        const inner = ctxWith({ [REAL]: [relation(DELEGATE, 'Any')], [OTHER]: [] });
        expect(
            judgeDispatch(
                read(
                    batch('batch', [proxy(REAL, 'Any', add(OTHER)), proxy(REAL, 'Any', add(OTHER))])
                ),
                DELEGATE,
                inner
            )
        ).toMatchObject({ reason: 'invalid-call' });
    });

    it('a coldkey swap announced by an earlier item refuses the items after it', () => {
        const announceSwap: TransactionMethod = {
            moduleName: 'SubtensorModule',
            callName: 'announce_coldkey_swap',
            args: { new_coldkey_hash: `0x${'33'.repeat(32)}` },
        };
        expect(
            judgeDispatch(read(batch('batch_all', [announceSwap, addStake])), REAL, own())
        ).toMatchObject({ reason: 'coldkey-swap' });
    });

    it('MaxProxies: the twenty-first relation is refused', () => {
        const full = Array.from({ length: 20 }, (_, at) => relation(key(`full ${at}`), 'Staking'));
        expect(judgeDispatch(read(add(OTHER)), REAL, ctxWith({ [REAL]: full }))).toMatchObject({
            reason: 'invalid-call',
        });
        expect(
            judgeDispatch(read(add(OTHER)), REAL, ctxWith({ [REAL]: full.slice(1) })).allowed
        ).toBe(true);
    });

    it('if_else: the fallback is judged on the state before the main call', () => {
        const ifElse: TransactionMethod = {
            moduleName: 'Utility',
            callName: 'if_else',
            args: { main: add(OTHER), fallback: add(OTHER) },
        };
        expect(asReal(ifElse).allowed).toBe(true);
    });

    it('calls that dispatch a call it never sees are refused', () => {
        const finalize: TransactionMethod = {
            moduleName: 'Crowdloan',
            callName: 'finalize',
            args: { crowdloan_id: 1 },
        };
        expect(asReal(finalize)).toMatchObject({ reason: 'unknown-call' });
        const stored: TransactionMethod = {
            moduleName: 'MevShield',
            callName: 'store_encrypted',
            args: { encrypted_call: '0x00' },
        };
        expect(judgeDispatch(read(stored), REAL, own())).toMatchObject({ reason: 'unknown-call' });
        const evm = { ...read(finalize), pallet: 'EVM', call: 'call' };
        expect(judgeDispatch(evm, REAL, own())).toMatchObject({ reason: 'unknown-call' });
    });
});

describe('judgeDispatch: doubt review, cycle 3', () => {
    const swapping = (state: 'announced' | 'none') =>
        ctxWith({ [REAL]: [] }, { coldkeySwap: account => (account === REAL ? state : 'none') });
    const swapCall = (callName: string): TransactionMethod => ({
        moduleName: 'SubtensorModule',
        callName,
        args: {},
    });

    // The account under a swap cannot dispatch a batch itself (batch_all is not on the
    // allow-list); a delegate's batch reaches it one proxy call at a time.
    const viaDelegate = (calls: TransactionMethod[]) =>
        judgeDispatch(
            read(
                batch(
                    'batch_all',
                    calls.map(call => proxy(REAL, 'Any', call))
                )
            ),
            DELEGATE,
            ctxWith(
                { [REAL]: [relation(DELEGATE, 'Any')] },
                { coldkeySwap: account => (account === REAL ? 'announced' : 'none') }
            )
        );

    it('the account under a swap cannot dispatch a batch of its own', () => {
        expect(
            judgeDispatch(
                read(batch('batch_all', [swapCall('dispute_coldkey_swap')])),
                REAL,
                swapping('announced')
            )
        ).toMatchObject({ reason: 'coldkey-swap', at: 'Utility.batch_all' });
    });

    it('a dispute earlier in the same transaction refuses the calls after it', () => {
        expect(
            viaDelegate([
                swapCall('dispute_coldkey_swap'),
                swapCall('clear_coldkey_swap_announcement'),
            ])
        ).toMatchObject({
            reason: 'coldkey-swap',
            at: 'Utility.batch_all › Proxy.proxy › SubtensorModule.clear_coldkey_swap_announcement',
        });
    });

    it('a dispute with no swap announced fails on chain and leaves the calls after it free', () => {
        const noSwap = ctxWith(
            { [REAL]: [relation(DELEGATE, 'Any')] },
            { coldkeySwap: () => 'none' }
        );
        expect(
            judgeDispatch(
                read(
                    batch('force_batch', [
                        proxy(REAL, 'Any', swapCall('dispute_coldkey_swap')),
                        proxy(REAL, 'Any', addStake),
                    ])
                ),
                DELEGATE,
                noSwap
            ).allowed
        ).toBe(true);
    });

    it('clearing the announcement lets the calls after it through', () => {
        expect(viaDelegate([swapCall('clear_coldkey_swap_announcement'), addStake]).allowed).toBe(
            true
        );
        expect(viaDelegate([addStake])).toMatchObject({ reason: 'coldkey-swap' });
    });

    it('if_else whose branches leave different states: what follows cannot be judged', () => {
        const announceSwap: TransactionMethod = {
            moduleName: 'SubtensorModule',
            callName: 'announce_coldkey_swap',
            args: { new_coldkey_hash: `0x${'33'.repeat(32)}` },
        };
        const ifElse = (fallback: TransactionMethod): TransactionMethod => ({
            moduleName: 'Utility',
            callName: 'if_else',
            args: { main: transfer('1'), fallback },
        });
        expect(judgeDispatch(read(ifElse(announceSwap)), REAL, swapping('none'))).toMatchObject({
            reason: 'state-unknown',
        });
        expect(judgeDispatch(read(ifElse(remark)), REAL, swapping('none')).allowed).toBe(true);
    });
});

describe('judgeDispatch: the root lock and the new swap calls (spec 482)', () => {
    const OTHER_COLDKEY = key('482 destination');
    // Calls 482 added are not in the 479 metadata the kit encodes with: built as read.
    const call482 = (callName: string, callIndex: number, args: CallStructure['args'] = []) =>
        ({ pallet: 'SubtensorModule', palletIndex: 7, call: callName, callIndex, args }) as const;
    const announceV2 = call482('announce_coldkey_swap_v2', 155, [
        { name: 'new_coldkey', value: { kind: 'account', publicKey: OTHER_COLDKEY } },
    ]);
    const release = call482('release_own_coldkey_swap_destination_reservation', 154);
    const swapTo = (to: PublicKeyHex): TransactionMethod => ({
        moduleName: 'SubtensorModule',
        callName: 'swap_coldkey_announced',
        args: { new_coldkey: to },
    });
    const bare = (callName: string): TransactionMethod => ({
        moduleName: 'SubtensorModule',
        callName,
        args: {},
    });
    const proxied = (inner: CallStructure): CallStructure => {
        const shell = read(proxy(REAL, 'Any', remark));
        return {
            ...shell,
            args: shell.args.map(arg =>
                arg.name === 'call' ? { name: 'call', value: { kind: 'call', call: inner } } : arg
            ),
        };
    };
    const batchOf = (items: readonly CallStructure[]): CallStructure => {
        const shell = read(batch('batch_all', [remark]));
        return {
            ...shell,
            args: [
                {
                    name: 'calls',
                    value: { kind: 'list', items: items.map(call => ({ kind: 'call', call })) },
                },
            ],
        };
    };
    const via = (state: ColdkeySwapState, calls: readonly CallStructure[]) =>
        judgeDispatch(
            batchOf(calls.map(proxied)),
            DELEGATE,
            ctxWith(
                { [REAL]: [relation(DELEGATE, 'Any')] },
                { coldkeySwap: account => (account === REAL ? state : 'none') }
            )
        );
    const after = (state: ColdkeySwapState, first: CallStructure) =>
        via(state, [first, read(addStake)]);

    it('the lock lets only the swap through; clearing and releasing stay out', () => {
        for (const state of ['locked', 'locked-announced'] as const) {
            expect(via(state, [read(addStake)])).toMatchObject({ reason: 'coldkey-swap' });
            for (const allowed of [
                read(bare('dispute_coldkey_swap')),
                announceV2,
                read(swapTo(OTHER_COLDKEY)),
            ]) {
                expect([allowed.call, via(state, [allowed]).allowed]).toEqual([allowed.call, true]);
            }
            expect(via(state, [read(bare('clear_coldkey_swap_announcement'))])).toMatchObject({
                reason: 'coldkey-swap',
            });
            expect(via(state, [release])).toMatchObject({ reason: 'coldkey-swap' });
        }
        // An announced swap without the lock lets both through, v2 among the swap's own.
        for (const allowed of [
            read(bare('clear_coldkey_swap_announcement')),
            release,
            announceV2,
        ]) {
            expect(via('announced', [allowed]).allowed).toBe(true);
        }
    });

    it('announcing through v2 refuses the calls after it, as the first announcement does', () => {
        expect(after('none', announceV2)).toMatchObject({ reason: 'coldkey-swap' });
    });

    it('the swap needs its announcement: without one it fails and the account stays as it was', () => {
        expect(after('none', read(swapTo(OTHER_COLDKEY))).allowed).toBe(true);
        expect(after('locked', read(swapTo(OTHER_COLDKEY)))).toMatchObject({
            reason: 'coldkey-swap',
        });
        expect(after('announced', read(swapTo(OTHER_COLDKEY))).allowed).toBe(true);
    });

    it('a swap to another key releases the lock; a self-swap keeps it', () => {
        expect(after('locked-announced', read(swapTo(OTHER_COLDKEY))).allowed).toBe(true);
        expect(after('locked-announced', read(swapTo(REAL)))).toMatchObject({
            reason: 'coldkey-swap',
        });
    });

    it('a dispute needs the announcement, under the lock too', () => {
        const dispute = read(bare('dispute_coldkey_swap'));
        expect(via('locked-announced', [dispute, announceV2])).toMatchObject({
            reason: 'coldkey-swap',
        });
        // Under the bare lock it fails; the account stays locked, and announcing still works.
        expect(via('locked', [dispute, announceV2]).allowed).toBe(true);
    });

    it('names the account the guard refused, not the first one under a swap', () => {
        const states: Record<PublicKeyHex, ColdkeySwapState> = {
            [REAL]: 'locked-announced',
            [DELEGATE]: 'disputed',
        };
        expect(
            judgeDispatch(
                proxied(read(bare('dispute_coldkey_swap'))),
                DELEGATE,
                ctxWith(
                    { [REAL]: [relation(DELEGATE, 'Any')] },
                    { coldkeySwap: account => states[account] ?? 'none' }
                )
            )
        ).toMatchObject({ reason: 'coldkey-swap', origin: DELEGATE });
        expect(via('locked', [read(addStake)])).toMatchObject({ origin: REAL });
    });

    it('a swap whose destination is not an account is refused, never guessed', () => {
        const unread = call482('swap_coldkey_announced', 126, [
            { name: 'new_coldkey', value: { kind: 'bytes', hex: '0x01' } },
        ]);
        expect(via('locked-announced', [unread])).toMatchObject({ reason: 'invalid-call' });
    });
});

describe('announcements withdrawn or vetoed, operations approved or cancelled', () => {
    const REAL = key('s6 real');
    const DELEGATE = key('s6 delegate');
    const HASH = `0x${'5a'.repeat(32)}`;
    const exists = (found: boolean | undefined) =>
        contextOf({}, { announcementExists: () => found });
    const withdraw = read({
        moduleName: 'Proxy',
        callName: 'remove_announcement',
        args: { real: REAL, call_hash: HASH },
    });
    const veto = read({
        moduleName: 'Proxy',
        callName: 'reject_announcement',
        args: { delegate: DELEGATE, call_hash: HASH },
    });

    it('needs the announcement on chain, asked of the right delegate and real', () => {
        const asked: string[][] = [];
        const ctx = contextOf(
            {},
            {
                announcementExists: (delegate, real, callHash) => {
                    asked.push([delegate, real, callHash]);
                    return true;
                },
            }
        );
        expect(judgeDispatch(withdraw, DELEGATE, ctx)).toEqual({ allowed: true });
        expect(judgeDispatch(veto, REAL, ctx)).toEqual({ allowed: true });
        expect(asked).toEqual([
            [DELEGATE, REAL, HASH],
            [DELEGATE, REAL, HASH],
        ]);
        expect(judgeDispatch(withdraw, DELEGATE, exists(false))).toMatchObject({
            allowed: false,
            reason: 'invalid-call',
        });
        expect(judgeDispatch(veto, REAL, exists(undefined))).toMatchObject({
            allowed: false,
            reason: 'state-unknown',
        });
    });

    it('an approval or a cancellation by a valid signatory set dispatches nothing', () => {
        const others = [key('s6 b'), key('s6 c')].sort();
        const call = (callName: 'approve_as_multi' | 'cancel_as_multi', threshold: number) =>
            read({
                moduleName: 'Multisig',
                callName,
                args:
                    callName === 'approve_as_multi'
                        ? {
                              threshold,
                              other_signatories: others,
                              maybe_timepoint: { height: 1, index: 0 },
                              call_hash: HASH,
                              max_weight: { ref_time: '0', proof_size: '0' },
                          }
                        : {
                              threshold,
                              other_signatories: others,
                              timepoint: { height: 1, index: 0 },
                              call_hash: HASH,
                          },
            });
        const signer = key('s6 a');
        for (const name of ['approve_as_multi', 'cancel_as_multi'] as const) {
            expect(judgeDispatch(call(name, 2), signer, contextOf({}))).toEqual({ allowed: true });
            expect(judgeDispatch(call(name, 1), signer, contextOf({}))).toMatchObject({
                allowed: false,
                reason: 'invalid-call',
            });
            // The sender among the others is the pallet's own refusal.
            expect(judgeDispatch(call(name, 2), others[0], contextOf({}))).toMatchObject({
                allowed: false,
            });
        }
    });
});
