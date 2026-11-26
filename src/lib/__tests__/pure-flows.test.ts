import { judgeDispatch } from '../proxy-filter-evaluator';
import {
    createPureMethod,
    feeFloatShortfall,
    handOverLeavesPhone,
    handOverShortfall,
    killPureBlocks,
    killPureMethod,
    removalLeavesPhone,
    removesLastController,
    rotationMethod,
} from '../pure-flows';
import { contextOf, encode, key, read, relation } from './fixtures/proxy-test-kit';

const SPAWNER = key('pure spawner');
const PURE = key('pure itself');
const NEXT = key('pure next controller');

describe('a pure proxy’s calls, as the 479 runtime reads them', () => {
    it('creates, rotates, hands over and kills with calls that encode and read back', () => {
        for (const method of [
            createPureMethod(),
            rotationMethod({ from: SPAWNER, to: NEXT }),
            killPureMethod({ spawner: SPAWNER, index: 0, height: 8_224_697, extIndex: 6 }),
        ]) {
            expect(read(method)).toMatchObject({
                pallet: method.moduleName,
                call: method.callName,
            });
            expect(encode(method)).toMatch(/^0x[0-9a-f]+$/);
        }
        expect(createPureMethod().args).toEqual({ proxy_type: 'Any', delay: 0, index: 0 });
    });

    it('a rotation removes the replaced controller with its own delay', () => {
        const rotation = read(rotationMethod({ from: SPAWNER, fromDelay: 7_200, to: NEXT }));
        const calls = rotation.args.find(arg => arg.name === 'calls')!.value;
        const removal = calls.kind === 'list' ? calls.items[1] : null;
        expect(
            removal?.kind === 'call'
                ? removal.call.args.find(arg => arg.name === 'delay')?.value
                : null
        ).toMatchObject({ value: 7_200n });
    });

    it('a rotation adds before it removes, and the spawner may run it as the pure', () => {
        const rotation = read(rotationMethod({ from: SPAWNER, to: NEXT }));
        const calls = rotation.args.find(arg => arg.name === 'calls')!.value;
        expect(
            calls.kind === 'list'
                ? calls.items.map(item => (item.kind === 'call' ? item.call.call : null))
                : null
        ).toEqual(['add_proxy', 'remove_proxy']);
        // Dispatched as the pure by its spawner, the one Any delegate it has.
        const asPure = read({
            moduleName: 'Proxy',
            callName: 'proxy',
            args: {
                real: PURE,
                force_proxy_type: 'Any',
                call: rotationMethod({ from: SPAWNER, to: NEXT }),
            },
        });
        const ctx = contextOf({ [PURE]: [relation(SPAWNER, 'Any')] });
        expect(judgeDispatch(asPure, SPAWNER, ctx)).toEqual({ allowed: true });
        expect(judgeDispatch(asPure, NEXT, ctx).allowed).toBe(false);
        // The one-batch shape is refused by the chain: batch_all filters a batch_all below it.
        const oneBatch = read({
            moduleName: 'Utility',
            callName: 'batch_all',
            args: {
                calls: [
                    {
                        moduleName: 'Balances',
                        callName: 'transfer_keep_alive',
                        args: { dest: PURE, value: '1000' },
                    },
                    {
                        moduleName: 'Proxy',
                        callName: 'proxy',
                        args: {
                            real: PURE,
                            force_proxy_type: 'Any',
                            call: rotationMethod({ from: SPAWNER, to: NEXT }),
                        },
                    },
                ],
            },
        });
        expect(judgeDispatch(oneBatch, SPAWNER, ctx)).toMatchObject({
            allowed: false,
            reason: 'nested-batch',
        });
    });

    it('a hand-over needs one proxy factor and a fee float above ED; exactly enough is enough', () => {
        const input = (free: bigint) => ({
            balance: { free, reserved: 0n, frozen: 0n },
            existentialDeposit: 500n,
            proxyDepositFactor: 33_000_000n,
            feeFloat: 120_000n,
        });
        expect(handOverShortfall(input(500n))).toBe(33_120_000n);
        expect(handOverShortfall(input(33_120_499n))).toBe(1n);
        expect(handOverShortfall(input(33_120_500n))).toBe(0n);
        // Frozen funds count against it, as the reserve rule reads them.
        expect(
            handOverShortfall({
                ...input(33_120_500n),
                balance: { free: 33_120_500n, reserved: 0n, frozen: 1_000n },
            })
        ).toBe(1_000n - 500n);
        // Never clamped: an empty pure first needs ED, then the factor and the fee on top.
        expect(handOverShortfall(input(0n))).toBe(33_120_500n);
    });

    it('the last full-control proxy of a pure is never removed; any other relation is', () => {
        const any = { delegate: '0x01', proxyType: 'Any', delay: 0 };
        const otherAny = { delegate: '0x02', proxyType: 'Any', delay: 0 };
        const staking = { delegate: '0x01', proxyType: 'Staking', delay: 0 };
        expect(
            removesLastController({ isPure: true, relations: [any, staking], removing: [any] })
        ).toBe(true);
        expect(
            removesLastController({ isPure: true, relations: [any, staking], removing: [staking] })
        ).toBe(false);
        expect(
            removesLastController({ isPure: true, relations: [any, otherAny], removing: [any] })
        ).toBe(false);
        expect(removesLastController({ isPure: false, relations: [any], removing: [any] })).toBe(
            false
        );
    });

    it('judges a set removed at once by what is left after all of it', () => {
        const any = { delegate: '0x01', proxyType: 'Any', delay: 0 };
        const otherAny = { delegate: '0x02', proxyType: 'Any', delay: 0 };
        const delayedAny = { delegate: '0x02', proxyType: 'Any', delay: 7_200 };
        const relations = [any, otherAny, delayedAny];
        expect(removesLastController({ isPure: true, relations, removing: [any, otherAny] })).toBe(
            false
        );
        expect(
            removesLastController({
                isPure: true,
                relations,
                removing: [any, otherAny, delayedAny],
            })
        ).toBe(true);
        // A relation is named exactly, its delay included: another delay is another relation.
        expect(
            removesLastController({
                isPure: true,
                relations: [any, otherAny],
                removing: [any, { ...otherAny, delay: 1 }],
            })
        ).toBe(false);
    });

    it('a fee float is what is left after this spend, by the fee rule; a warning only', () => {
        const input = (free: bigint) => ({
            balance: { free, reserved: 0n, frozen: 0n },
            existentialDeposit: 500n,
            spend: 93_000_000n,
            feeFloat: 100_000n,
        });
        expect(feeFloatShortfall(input(93_100_500n))).toBe(0n);
        expect(feeFloatShortfall(input(93_000_500n))).toBe(100_000n);
    });
});

describe('what stops a kill (§7.6)', () => {
    const constants = { proxyDepositBase: 60_000_000n, proxyDepositFactor: 33_000_000n };
    const shaped = {
        relations: [{ delegate: NEXT, proxyType: 'Any', delay: 0 }],
        depositRao: 93_000_000n,
    };
    const clear = {
        reach: 'route' as const,
        creationVerified: true,
        openAnnouncements: 0,
        proxies: shaped,
        constants,
        holdings: [],
    };

    it('nothing, once every condition holds', () => {
        expect(killPureBlocks(clear)).toEqual([]);
    });

    it('each condition on its own, in a fixed order', () => {
        expect(killPureBlocks({ ...clear, reach: 'none' })).toEqual(['no-any-route']);
        // Not known — not read, or a key not connected yet: nothing said, its page decides.
        expect(killPureBlocks({ ...clear, reach: 'unknown' })).toEqual([]);
        // No creation point, no kill to plan: that is said, never a route's absence.
        expect(killPureBlocks({ ...clear, reach: undefined, creationVerified: false })).toEqual([
            'creation-unverified',
        ]);
        // Reached only through a multisig waiting for approvals: said as that.
        expect(killPureBlocks({ ...clear, reach: 'multisig-only' })).toEqual(['multisig-only']);
        expect(killPureBlocks({ ...clear, creationVerified: false })).toEqual([
            'creation-unverified',
        ]);
        expect(killPureBlocks({ ...clear, openAnnouncements: 1 })).toEqual(['announcements-open']);
        expect(
            killPureBlocks({
                ...clear,
                proxies: { ...shaped, relations: [...shaped.relations, shaped.relations[0]] },
            })
        ).toEqual(['proxies-changed']);
        expect(
            killPureBlocks({ ...clear, proxies: { ...shaped, depositRao: 126_000_000n } })
        ).toEqual(['proxies-changed']);
        expect(killPureBlocks({ ...clear, proxies: undefined })).toEqual(['proxies-changed']);
        expect(killPureBlocks({ ...clear, controls: true })).toEqual(['controls']);
        expect(killPureBlocks({ ...clear, signatory: true })).toEqual(['signatory']);
        expect(killPureBlocks({ ...clear, holdings: ['balance', 'subnet'] })).toEqual([
            'balance',
            'subnet',
        ]);
        expect(
            killPureBlocks({
                reach: 'none',
                creationVerified: false,
                openAnnouncements: 2,
                proxies: undefined,
                constants,
                holdings: ['stake'],
                controls: true,
                signatory: true,
            })
        ).toEqual([
            'no-any-route',
            'creation-unverified',
            'announcements-open',
            'proxies-changed',
            'controls',
            'signatory',
            'stake',
        ]);
    });
});

describe('a hand-over that leaves the phone without the pure proxy', () => {
    const HERE = 'here';
    const OLD_ELSEWHERE = 'old-elsewhere';
    const onPhone = (account: string) => account === HERE;
    const held = { delegate: HERE };
    const away = { delegate: OLD_ELSEWHERE };

    it('is said when the last full-control proxy held here goes to an account elsewhere', () => {
        expect(
            handOverLeavesPhone({
                newController: 'new',
                removeOld: true,
                controllers: [held],
                replaced: held,
                onPhone,
            })
        ).toBe(true);
    });

    it('is not when nothing is lost: kept old, the new one here, or another held here', () => {
        const base = {
            newController: 'new',
            removeOld: true,
            controllers: [held],
            replaced: held,
            onPhone,
        };
        expect(handOverLeavesPhone({ ...base, removeOld: false })).toBe(false);
        expect(handOverLeavesPhone({ ...base, newController: HERE })).toBe(false);
        expect(handOverLeavesPhone({ ...base, controllers: [away, held], replaced: away })).toBe(
            false
        );
        expect(handOverLeavesPhone({ ...base, replaced: undefined })).toBe(false);
    });
});

describe('a removal that leaves this phone without the account (2026-10-30)', () => {
    const HERE = key('leaves phone here');
    const ELSEWHERE = key('leaves phone elsewhere');
    const onPhone = (delegate: string) => delegate === HERE;

    it('is said where this phone’s only full-control proxy goes and another stays elsewhere', () => {
        const relations = [relation(HERE, 'Any', 0), relation(ELSEWHERE, 'Any', 0)];
        expect(
            removalLeavesPhone({ relations, removing: [relation(HERE, 'Any', 0)], onPhone })
        ).toBe(true);
    });

    it('is not said while another one on this phone stays, nor where none stays at all', () => {
        const HERE_TOO = key('leaves phone here too');
        expect(
            removalLeavesPhone({
                relations: [relation(HERE, 'Any', 0), relation(HERE_TOO, 'Any', 0)],
                removing: [relation(HERE, 'Any', 0)],
                onPhone: delegate => delegate === HERE || delegate === HERE_TOO,
            })
        ).toBe(false);
        // None left anywhere is the last-controller refusal, not this.
        expect(
            removalLeavesPhone({
                relations: [relation(HERE, 'Any', 0)],
                removing: [relation(HERE, 'Any', 0)],
                onPhone,
            })
        ).toBe(false);
        // Removing someone else's leaves this phone's.
        expect(
            removalLeavesPhone({
                relations: [relation(HERE, 'Any', 0), relation(ELSEWHERE, 'Any', 0)],
                removing: [relation(ELSEWHERE, 'Any', 0)],
                onPhone,
            })
        ).toBe(false);
    });
});
