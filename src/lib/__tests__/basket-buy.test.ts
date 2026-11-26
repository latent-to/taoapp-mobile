import { decodeAddress, encodeAddress } from '@polkadot/util-crypto';
import { u8aToHex } from '@polkadot/util';
import {
    BASKET_SUMMARY_RUNTIME_METHOD,
    basketBuyKeys,
    basketBuyResult,
    buildStakeIntoBasketMethod,
    basketCoverage,
    buyAdmission,
    buyReturnRao,
    coverBlocks,
    coverPercentText,
    coverWarns,
    buyMaximumForMode,
    buyMaximumRao,
    buyMinimumRao,
    coverageDropped,
    decodeAllBasketSummaries,
    decodeBasketSummary,
    fetchBasketBuyCheck,
    hotkeyFromUidsKey,
    legsMinimumRao,
    MAX_BASKET_QUEUE_ROWS,
    MAX_STAKING_HOTKEYS,
    queueUnpriced,
    shapeBasketList,
    type BasketBuyCheck,
    type BasketHolding,
    type BasketQueueRow,
} from '@/src/lib/basket-buy';
import { FINNEY_FLUSH_FUND, TESTNET_REFUSED_FUND } from './fixtures/basket-queue-funds';
import { rootClaimKeys } from '@/src/lib/root-claim';
import { myValidatorsKeys } from '@/src/lib/my-validators';

// Mainnet, block 9,200,994: `get_validator_basket_summary` of a three-holding fund, verbatim.
const LIVE_HOTKEY = '5D4oo3Z5VFUJtFWcK9wtfPqkGnzVubSFMnWnMKUVkDxsrWSj';
const LIVE_SUMMARY =
    '0x2c50388e613feadf0f4a2643453a6dfd28d868001e6e2288c2333c06d2640a5b3f010000000000003f01000000000000a62c000000000000000000000000000000000000000000000c0e002b33000000000000730000000000000073000000000000001100ef4b000000000000a300000000000000a3000000000000001e00563200000000000029000000000000002900000000000000';
const COLDKEY = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';
const OTHER = '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty';
const RAO = 1_000_000_000n;

/** A holding marked at its sale, in a cheap pool (a thousand alpha to the TAO). */
const holding = (netuid: number, realizableRao: bigint): BasketHolding => ({
    netuid,
    alphaRao: realizableRao * 1000n,
    spotRao: realizableRao,
    realizableRao,
});

/**
 * The chain's split (`deploy_tao_into_basket`), as an oracle: holdings worth something, each
 * leg `floor(a · w / S)` but the last, which takes the remainder.
 */
const chainSplit = (weights: readonly bigint[], amountRao: bigint): bigint[] => {
    const kept = weights.filter(weight => weight > 0n);
    const total = kept.reduce((sum, weight) => sum + weight, 0n);
    const legs = kept.slice(0, -1).map(weight => (amountRao * weight) / total);
    return [...legs, amountRao - legs.reduce((sum, leg) => sum + leg, 0n)];
};
const queueOf = (rows: readonly (readonly [number, bigint])[]): BasketQueueRow[] =>
    rows.map(([netuid, alphaRao]) => ({ netuid, alphaRao }));

describe('the call', () => {
    it('is stake_into_basket with the hotkey and the amount in rao, exactly', () => {
        expect(buildStakeIntoBasketMethod(LIVE_HOTKEY, 18_446_744_073_709_551_615n)).toEqual({
            moduleName: 'SubtensorModule',
            callName: 'stake_into_basket',
            args: {
                hotkey: u8aToHex(decodeAddress(LIVE_HOTKEY)),
                amount_staked: '18446744073709551615',
            },
        });
        expect(() => buildStakeIntoBasketMethod(LIVE_HOTKEY, 0n)).toThrow();
    });
});

describe('decodeBasketSummary', () => {
    it('decodes the live summary field by field', () => {
        expect(decodeBasketSummary(LIVE_SUMMARY)).toEqual({
            hotkey: LIVE_HOTKEY,
            navRao: 319n,
            spotNavRao: 319n,
            shares: 11_430n,
            depositedRao: 0n,
            redeemedRao: 0n,
            holdings: [
                { netuid: 14, alphaRao: 13_099n, spotRao: 115n, realizableRao: 115n },
                { netuid: 17, alphaRao: 19_439n, spotRao: 163n, realizableRao: 163n },
                { netuid: 30, alphaRao: 12_886n, spotRao: 41n, realizableRao: 41n },
            ],
        });
    });

    it('refuses bytes that do not fit the layout', () => {
        expect(() => decodeBasketSummary(`${LIVE_SUMMARY}00`)).toThrow(/layout/);
        expect(() => decodeBasketSummary(LIVE_SUMMARY.slice(0, -2))).toThrow(/layout/);
        expect(() => decodeBasketSummary('0x00')).toThrow(/layout/);
    });
});

describe('the list of every basket', () => {
    const body = LIVE_SUMMARY.slice(2);

    it('decodes a vector of summaries, each as the single read decodes it', () => {
        const one = decodeBasketSummary(LIVE_SUMMARY);
        expect(decodeAllBasketSummaries(`0x08${body}${body}`)).toEqual([one, one]);
        expect(decodeAllBasketSummaries('0x00')).toEqual([]);
    });

    it('reads Root validators from their Uids keys', () => {
        const prefix = basketBuyKeys.rootUidsPrefix();
        const key = myValidatorsKeys.uids(0, decodeAddress(LIVE_HOTKEY));
        expect(key.startsWith(prefix)).toBe(true);
        expect(hotkeyFromUidsKey(key)).toBe(LIVE_HOTKEY);
    });

    it('refuses a vector whose bytes do not fit', () => {
        expect(() => decodeAllBasketSummaries(`0x08${body}`)).toThrow(/layout/);
        expect(() => decodeAllBasketSummaries(`0x04${body}00`)).toThrow(/layout/);
    });

    it('keeps Root funds worth something or held, largest first, with a part only when there is one', () => {
        const base = decodeBasketSummary(LIVE_SUMMARY);
        const at = (hotkey: string, navRao: bigint) => ({ ...base, hotkey, navRao });
        const list = shapeBasketList(
            [at('small', 5n), at('empty', 0n), at('big', 900n), at('held', 0n), at('left', 999n)],
            new Map([
                ['small', 0n],
                ['held', 42n],
                ['left', 7n],
            ]),
            new Set(['small', 'empty', 'big', 'held'])
        );
        expect(list.map(entry => [entry.hotkey, entry.positionRao])).toEqual([
            ['big', null],
            ['small', null],
            ['held', '42'],
        ]);
    });
});

describe('the least a buy can be', () => {
    it('gives every leg of the split at least one rao: ceil(S / lightest leg but the last)', () => {
        const live = decodeBasketSummary(LIVE_SUMMARY).holdings;
        // 115 + 163 + 41 = 319; the last (SN30) takes the remainder, so 115 decides:
        // ceil(319 · 1.001 / 115) = 3.
        expect(legsMinimumRao(live, [])).toBe(3n);
        // Oracle: at 3 every non-last leg is ≥ 1, at 2 one is 0.
        const legs = (a: bigint) => live.slice(0, -1).map(h => (a * h.realizableRao) / 319n);
        expect(legs(3n).every(leg => leg >= 1n)).toBe(true);
        expect(legs(2n).some(leg => leg === 0n)).toBe(true);
    });

    it('skips holdings worth nothing, as the split does', () => {
        // ceil(40 · 1.001 / 10) = 5: 4 would leave no headroom at all.
        expect(
            legsMinimumRao([holding(1, 0n), holding(2, 10n), holding(3, 0n), holding(4, 30n)], [])
        ).toBe(5n);
    });

    it('is one rao for an empty fund or a single holding: the whole buy is one slot', () => {
        expect(legsMinimumRao([], [])).toBe(1n);
        expect(legsMinimumRao([holding(0, 0n)], [])).toBe(1n);
        expect(legsMinimumRao([holding(5, 7n)], [])).toBe(1n);
    });

    it('is the higher of the chain floor and the split floor', () => {
        const fund = [holding(1, 1_000n), holding(2, 10_000n * RAO)];
        // A 1,000-rao crumb beside 10,000 τ: ceil(10,000.000001 τ · 1.001 / 1,000 rao).
        expect(legsMinimumRao(fund, [])).toBe(10_010_000_002n);
        expect(buyMinimumRao(2_000_000n, fund, [])).toBe(10_010_000_002n);
        expect(buyMinimumRao(2_000_000n, [holding(1, RAO), holding(2, RAO)], [])).toBe(2_000_000n);
    });

    it('covers what the flush added on Testnet, where the shown minimum was refused', () => {
        const fund = TESTNET_REFUSED_FUND;
        const holdings = decodeBasketSummary(fund.summary).holdings;
        const queue = queueOf(fund.queue);
        // The chain's weights at the split: the summary, plus what the flush credited to 556.
        const weights = holdings.map(
            h => h.realizableRao + (h.netuid === fund.flushedNetuid ? fund.flushedWorthRao : 0n)
        );
        // The oracle refuses the amount the chain refused, as the chain did: one leg is 0.
        expect(chainSplit(weights, fund.refusedRao)).toContain(0n);
        const minimum = legsMinimumRao(holdings, queue);
        expect(minimum).toBeGreaterThan(fund.refusedRao);
        expect(chainSplit(weights, minimum).every(leg => leg >= 1n)).toBe(true);
        // This fund's queue holds rows on subnets outside the split: it is not offered at all.
        expect(queueUnpriced(holdings, queue, 0)).toBe(true);
    });

    it('is at least what the chain accepted on Finney, and above what it refused', () => {
        const fund = FINNEY_FLUSH_FUND;
        const holdings = decodeBasketSummary(fund.summary).holdings;
        const queue = queueOf(fund.queue);
        // Today's rule, from the summary alone, gave the refused amount.
        const kept = holdings.filter(h => h.realizableRao > 0n);
        const total = kept.reduce((sum, h) => sum + h.realizableRao, 0n);
        const lightest = kept
            .slice(0, -1)
            .reduce((low, h) => (h.realizableRao < low ? h.realizableRao : low), total);
        expect((total + lightest - 1n) / lightest).toBe(fund.refusedRao);
        // A larger amount only grows every leg, so anything from the accepted amount up splits.
        const minimum = buyMinimumRao(2_000_000n, holdings, queue);
        expect(minimum).toBeGreaterThanOrEqual(fund.acceptedRao);
        expect(queueUnpriced(holdings, queue, 0)).toBe(false);
    });

    // Three legs: 1,000 + 9,000 + 90,000 (the last), each in a pool of a thousand alpha to the TAO.
    const three = [holding(1, 1_000n), holding(2, 9_000n), holding(3, 90_000n)];
    /** A leg's slice at the minimum's own bound: S' grown by the headroom (× 1001 / 1000). */
    const sliceAt = (amountRao: bigint, legRao: bigint, worthRao: bigint) =>
        (amountRao * legRao * 1000n) / (worthRao * 1001n);

    it('adds the queue to the fund: exact at the boundary', () => {
        // 9,000,000 alpha queued on SN3: worth at most ceil(9,000,000 · 90,001 / 90,000,000)
        // + 1 = 9,002, so S' = 109,002 and the 1,000-rao leg decides: ceil(109,002 · 1.001 / 1,000).
        const queue = queueOf([[3, 9_000_000n]]);
        expect(legsMinimumRao(three, queue)).toBe(110n);
        expect(sliceAt(110n, 1_000n, 109_002n)).toBe(1n);
        expect(sliceAt(109n, 1_000n, 109_002n)).toBe(0n);
        // Without the queue: ceil(100,000 · 1.001 / 1,000) = 101.
        expect(legsMinimumRao(three, [])).toBe(101n);
    });

    it("counts a row below the chain's threshold: it can cross before the buy lands", () => {
        // 4,000,000 alpha on SN2 is worth about 4,000 rao, far below 500,000: still counted,
        // ceil(4,000,000 · 9,001 / 9,000,000) + 1 = 4,002, so ceil(104,002 · 1.001 / 1,000) = 105.
        expect(legsMinimumRao(three, queueOf([[2, 4_000_000n]]))).toBe(105n);
    });

    it('leaves a row on a subnet outside the split to the admission', () => {
        expect(legsMinimumRao(three, queueOf([[9, 4_000_000n]]))).toBe(101n);
    });

    it('asks a priced pool for a slice that buys something, and the root slot for one rao', () => {
        // SN1 at one TAO to the alpha: one rao buys nothing, the leg needs ceil(2 · 1,001 / 1,000)
        // = 3 rao, so ceil(3 · 100,000 · 1.001 / 1,000) = 301.
        const priced = { netuid: 1, alphaRao: 1_000n, spotRao: 1_000n, realizableRao: 1_000n };
        expect(legsMinimumRao([priced, holding(2, 9_000n), holding(3, 90_000n)], [])).toBe(301n);
        // The same pool as the last leg: it takes the remainder, never below a · w / S, so it
        // needs a > (3 − 1) · 11,000 · 1.001 / 1,000 = 22.022, so 23. The 1,000-rao first leg
        // alone would ask ceil(11,000 · 1.001 / 1,000) = 12.
        const lastPriced = [holding(1, 1_000n), holding(2, 9_000n), { ...priced, netuid: 3 }];
        expect(legsMinimumRao(lastPriced, [])).toBe(23n);
        // Oracle, the chain's split over S = 11,000: at 23 the last leg gets 3 rao, at 22 only 2.
        expect(chainSplit([1_000n, 9_000n, 1_000n], 23n)).toEqual([2n, 18n, 3n]);
        expect(chainSplit([1_000n, 9_000n, 1_000n], 22n)).toEqual([2n, 18n, 2n]);
        // The root slot takes TAO as it is, whatever its 1:1 mark says.
        const root = { ...priced, netuid: 0 };
        expect(legsMinimumRao([root, holding(2, 9_000n), holding(3, 90_000n)], [])).toBe(101n);
    });
});

describe('a queue the minimum cannot price', () => {
    const fund = [holding(1, 1_000n), holding(2, 0n), holding(3, 90_000n)];

    it('is a row on a subnet the fund does not hold, or holds at no worth', () => {
        expect(queueUnpriced(fund, queueOf([[9, 1n]]), 0)).toBe(true);
        expect(queueUnpriced(fund, queueOf([[2, 1n]]), 0)).toBe(true);
        expect(
            queueUnpriced(
                fund,
                queueOf([
                    [1, 5n],
                    [3, 7n],
                ]),
                0
            )
        ).toBe(false);
        expect(queueUnpriced(fund, queueOf([[9, 0n]]), 0)).toBe(false);
        expect(queueUnpriced(fund, [], 0)).toBe(false);
    });

    it('is any queue while the fund holds as many snapshots as the chain allows', () => {
        const one = queueOf([[1, 5n]]);
        expect(queueUnpriced(fund, one, MAX_BASKET_QUEUE_ROWS - 1)).toBe(false);
        expect(queueUnpriced(fund, one, MAX_BASKET_QUEUE_ROWS)).toBe(true);
        expect(queueUnpriced(fund, [], MAX_BASKET_QUEUE_ROWS)).toBe(false);
    });

    it('is a queue longer than one flush settles', () => {
        const rows = (n: number) => queueOf(Array.from({ length: n }, () => [1, 1n] as const));
        expect(queueUnpriced(fund, rows(MAX_BASKET_QUEUE_ROWS), 0)).toBe(false);
        expect(queueUnpriced(fund, rows(MAX_BASKET_QUEUE_ROWS + 1), 0)).toBe(true);
    });
});

describe('the most a buy can be', () => {
    it('is what can be spent alive, less the fee the account pays itself', () => {
        expect(buyMaximumRao(5n * RAO, 5_370_044n)).toBe(5n * RAO - 5_370_044n);
        expect(buyMaximumRao(5_370_044n, 5_370_044n)).toBe(0n);
        expect(buyMaximumRao(1n, 2n)).toBe(0n);
    });
});

describe('the most a buy can be, per transport', () => {
    const balances = (free: bigint, reserved = 0n, frozen = 0n) => ({ free, reserved, frozen });
    const ED = 500n;
    // Live mainnet fees for the largest fund: the call alone, and the wrapper beside it.
    const fee = { totalRao: 5_370_044n + 4_100_000n, wrapperRao: 4_100_000n };

    it('keeps the existential deposit and takes the whole fee where the account pays it all', () => {
        for (const mode of ['direct', 'external', 'off'] as const) {
            expect(
                buyMaximumForMode({
                    balances: balances(10n * RAO),
                    existentialDepositRao: ED,
                    fee,
                    mode,
                })
            ).toBe(10n * RAO - ED - fee.totalRao);
        }
    });

    it('leaves the envelope to the relay account in personal mode', () => {
        expect(
            buyMaximumForMode({
                balances: balances(10n * RAO),
                existentialDepositRao: ED,
                fee,
                mode: 'personal',
            })
        ).toBe(10n * RAO - ED - (fee.totalRao - fee.wrapperRao));
    });

    it('keeps what locks hold beyond the reserve, when that is more than the deposit', () => {
        expect(
            buyMaximumForMode({
                balances: balances(10n * RAO, 1n * RAO, 3n * RAO),
                existentialDepositRao: ED,
                fee,
                mode: 'direct',
            })
        ).toBe(10n * RAO - 2n * RAO - fee.totalRao);
    });

    it('is zero, never negative, when the fee and the deposit eat it all', () => {
        expect(
            buyMaximumForMode({
                balances: balances(fee.totalRao + ED),
                existentialDepositRao: ED,
                fee,
                mode: 'direct',
            })
        ).toBe(0n);
        expect(
            buyMaximumForMode({
                balances: balances(1n),
                existentialDepositRao: ED,
                fee,
                mode: 'direct',
            })
        ).toBe(0n);
    });

    it('is exact to the rao: one rao more than the maximum is over what can be spent', () => {
        const max = buyMaximumForMode({
            balances: balances(7_123_456_789n),
            existentialDepositRao: ED,
            fee,
            mode: 'direct',
        });
        expect(max + fee.totalRao + ED).toBe(7_123_456_789n);
    });
});

describe('storage keys read before a buy', () => {
    it('match live mainnet keys: Twox64Concat for both coldkey swap maps', () => {
        // Read back from `state_getKeysPaged` on mainnet, verbatim, with the account each names.
        expect(
            basketBuyKeys.coldkeySwapAnnouncement(
                decodeAddress('5Gn4FVZ6qZHbdG5nBkCY1Wg4nP2V9DPbXDLk8g84MtMSLFnX')
            )
        ).toBe(
            '0x658faa385070e074c85bf6b568cf055522728d437b9d3b8c63d994de955b15af12f05dc81264fcb3d07aa5678150e704d8baf8921395945eb80ef4c48e111d87908511607cb16f57'
        );
        expect(
            basketBuyKeys.coldkeySwapDispute(
                decodeAddress('5DhAqMpdYNWyHxdW64S23SeESabdHKFWXJph693obp8BNKsi')
            )
        ).toBe(
            '0x658faa385070e074c85bf6b568cf055576186cfb3064f06480e4a48060032c0c9b7e692b3d4b832a480be1d3ffbf4b55d42c5edb19aec4f70c7420378fa7987f212b6bcf4952ca18'
        );
    });

    it('reads the seed as a bare value under the pallet, as a storage alias is stored', () => {
        expect(basketBuyKeys.seedInProgress()).toBe(
            '0x658faa385070e074c85bf6b568cf0555396cec59f418eabc5c59acdbc165c0ab'
        );
    });
});

describe('fetchBasketBuyCheck', () => {
    const reader = (over: {
        uid?: string | null;
        seed?: string | null;
        announced?: string | null;
        /** `SubnetLimit` as stored; unset reads as the default, 128. */
        subnetLimit?: string | null;
        rows?: number;
        stakingHotkeys?: string[];
        /** Staking hotkeys under which the coldkey still has shares to redeem, and their rows. */
        owed?: Record<string, number>;
        /** `DeferredBasketRates` rows under the fund. */
        deferred?: number;
    }) => {
        const coldkey = decodeAddress(COLDKEY);
        const hotkey = decodeAddress(LIVE_HOTKEY);
        const staking = (over.stakingHotkeys ?? []).map(address => decodeAddress(address));
        const encodeVec = (list: Uint8Array[]) =>
            u8aToHex(new Uint8Array([list.length << 2, ...list.flatMap(entry => [...entry])]));
        const reads = {
            callRuntime: async (method: string, args: string) => {
                expect(method).toBe(BASKET_SUMMARY_RUNTIME_METHOD);
                expect(args).toBe(u8aToHex(hotkey));
                return LIVE_SUMMARY;
            },
            getStorageRaw: async (key: string) => {
                if (key === myValidatorsKeys.uids(0, hotkey)) {
                    return over.uid === undefined ? '0x0500' : over.uid;
                }
                if (key === basketBuyKeys.seedInProgress()) return over.seed ?? null;
                if (key === basketBuyKeys.coldkeySwapAnnouncement(coldkey)) {
                    return over.announced ?? null;
                }
                if (key === basketBuyKeys.coldkeySwapDispute(coldkey)) return null;
                if (key === rootClaimKeys.subnetLimit()) return over.subnetLimit ?? null;
                if (key === rootClaimKeys.stakingHotkeys(coldkey)) {
                    return staking.length === 0 ? null : encodeVec(staking);
                }
                // What the coldkey holds under the other staking hotkeys: nothing to redeem.
                const zero = new Uint8Array(32);
                const isUnder = (sample: string) => key.startsWith(sample.slice(0, 66));
                const owedHotkey = Object.keys(over.owed ?? {}).find(
                    address => key === rootClaimKeys.basketClaimed(decodeAddress(address), coldkey)
                );
                if (owedHotkey !== undefined) return `0x${'ff'.repeat(16)}`;
                if (
                    isUnder(rootClaimKeys.basketClaimed(zero, zero)) ||
                    isUnder(rootClaimKeys.rootShares('Alpha', zero, zero)) ||
                    isUnder(rootClaimKeys.rootShares('AlphaV2', zero, zero))
                ) {
                    return null;
                }
                throw new Error(`unexpected key ${key}`);
            },
            countKeys: async (prefix: string) => {
                if (prefix === rootClaimKeys.escrowRowsPrefix('AlphaV2', hotkey)) {
                    return over.rows ?? 3;
                }
                if (prefix === rootClaimKeys.deferredRatesPrefix(hotkey)) return over.deferred ?? 0;
                const owed = Object.entries(over.owed ?? {}).find(
                    ([address]) =>
                        prefix === rootClaimKeys.escrowRowsPrefix('AlphaV2', decodeAddress(address))
                );
                return owed ? owed[1] : 0;
            },
            getStorageKeysPaged: async (prefix: string) =>
                prefix === queuePrefix ? Object.keys(queued).sort() : ([] as string[]),
        };
        return {
            ...reads,
            getStorageBatch: async (keys: string[]) =>
                new Map(
                    await Promise.all(
                        keys.map(
                            async key =>
                                [
                                    key,
                                    key in queued ? queued[key] : await reads.getStorageRaw(key),
                                ] as const
                        )
                    )
                ),
        };
    };
    const queuePrefix = rootClaimKeys.pendingDepositsPrefix(decodeAddress(LIVE_HOTKEY));
    let queued: Record<string, string> = {};
    const queueKey = (netuid: number) =>
        `${queuePrefix}${(netuid & 0xff).toString(16).padStart(2, '0')}${(netuid >> 8)
            .toString(16)
            .padStart(2, '0')}`;

    it('reads the queue under the hotkey: Identity netuid (u16 LE), an AlphaBalance u64 each', async () => {
        queued = {
            [queueKey(14)]: '0x0a00000000000000',
            [queueKey(556)]: '0xda31310600000000',
        };
        try {
            const check = await fetchBasketBuyCheck(reader({}), {
                coldkey: COLDKEY,
                hotkey: LIVE_HOTKEY,
            });
            expect(check.deferredRows).toBe(0);
            expect(
                (
                    await fetchBasketBuyCheck(reader({ deferred: 256 }), {
                        coldkey: COLDKEY,
                        hotkey: LIVE_HOTKEY,
                    })
                ).deferredRows
            ).toBe(256);
            expect(check.queue).toEqual([
                { netuid: 14, alphaRao: 10n },
                { netuid: 556, alphaRao: 103_887_322n },
            ]);
            queued = { [queueKey(14)]: '0x0a00' };
            await expect(
                fetchBasketBuyCheck(reader({}), { coldkey: COLDKEY, hotkey: LIVE_HOTKEY })
            ).rejects.toThrow('Invalid basket queue value');
        } finally {
            queued = {};
        }
    });

    it('reads the fund, root membership, the seed, the coldkey swap and the exit at once', async () => {
        const check = await fetchBasketBuyCheck(reader({}), {
            coldkey: COLDKEY,
            hotkey: LIVE_HOTKEY,
        });
        expect(check.summary.holdings).toHaveLength(3);
        expect(check).toMatchObject({
            onRoot: true,
            seeding: false,
            coldkeySwap: false,
            exit: {
                single: true,
                claimAll: true,
                claimAllNow: true,
                stakingHotkeys: 0,
                alreadyStaking: false,
            },
        });
    });

    it('leaves a full Finney fund its single exit, and refuses it where the fund can still grow', async () => {
        // 129 rows: all of Finney's 128 subnets and the root slot — the chain admits it.
        const finney = await fetchBasketBuyCheck(reader({ rows: 129 }), {
            coldkey: COLDKEY,
            hotkey: LIVE_HOTKEY,
        });
        expect(finney.exit).toMatchObject({ single: true, claimAll: true });
        // Testnet (1024 subnets): the same fund may gain a row before the claim lands, so
        // only the coldkey-wide claim is its exit.
        const testnet = await fetchBasketBuyCheck(reader({ rows: 129, subnetLimit: '0x0004' }), {
            coldkey: COLDKEY,
            hotkey: LIVE_HOTKEY,
        });
        expect(testnet.exit).toMatchObject({ single: false, claimAll: true });
    });

    it('notices a validator already in the list, which a buy does not add again', async () => {
        const check = await fetchBasketBuyCheck(
            reader({ stakingHotkeys: [OTHER, encodeAddress(decodeAddress(LIVE_HOTKEY), 42)] }),
            { coldkey: COLDKEY, hotkey: LIVE_HOTKEY }
        );
        expect(check.exit).toMatchObject({ stakingHotkeys: 2, alreadyStaking: true });
    });

    it('counts a staking hotkey the coldkey still has shares under into the exit', async () => {
        // OTHER holds 250 rows. With shares owed there, claim_root walks it and the buy's
        // exit through "all" is gone; without them the runtime skips it.
        const owing = await fetchBasketBuyCheck(
            reader({ stakingHotkeys: [OTHER], owed: { [OTHER]: 250 } }),
            { coldkey: COLDKEY, hotkey: LIVE_HOTKEY }
        );
        expect(owing.exit.claimAll).toBe(false);
        // OTHER alone is already past the budget (1 + 250 > 248): the buy breaks nothing.
        expect(owing.exit.claimAllNow).toBe(false);
        const settled = await fetchBasketBuyCheck(reader({ stakingHotkeys: [OTHER] }), {
            coldkey: COLDKEY,
            hotkey: LIVE_HOTKEY,
        });
        expect(settled.exit.claimAll).toBe(true);
    });

    it('tells a buy that breaks Claim all from one that finds it fitting today', async () => {
        // OTHER owes 243 rows: today 1 + 243 = 244 fits; with this fund's 3 rows the walk is
        // 2 + 246 = 248 — still in. At 244 rows, 2 + 247 = 249 is past it, today 245 is not.
        const fits = await fetchBasketBuyCheck(
            reader({ stakingHotkeys: [OTHER], owed: { [OTHER]: 243 } }),
            { coldkey: COLDKEY, hotkey: LIVE_HOTKEY }
        );
        expect(fits.exit).toMatchObject({ claimAll: true, claimAllNow: true });
        const breaks = await fetchBasketBuyCheck(
            reader({ stakingHotkeys: [OTHER], owed: { [OTHER]: 244 } }),
            { coldkey: COLDKEY, hotkey: LIVE_HOTKEY }
        );
        expect(breaks.exit).toMatchObject({ claimAll: false, claimAllNow: true });
    });

    it('reads off-root, seeding and an announced coldkey swap', async () => {
        const check = await fetchBasketBuyCheck(
            reader({ uid: null, seed: '0x01', announced: '0x00' }),
            { coldkey: COLDKEY, hotkey: LIVE_HOTKEY }
        );
        expect(check).toMatchObject({ onRoot: false, seeding: true, coldkeySwap: true });
    });
});

describe('what a buy returns', () => {
    const base = decodeBasketSummary(LIVE_SUMMARY);
    const fund = (rows: [bigint, bigint][], shares = base.shares) => ({
        ...base,
        shares,
        holdings: rows.map(([spotRao, realizableRao], i) => ({
            netuid: i + 1,
            alphaRao: 1_000n,
            spotRao,
            realizableRao,
        })),
    });

    it('is priced by the least-covered holding, exactly', () => {
        expect(
            basketCoverage(
                fund([
                    [1_000n, 990n],
                    [7n, 3n],
                    [500n, 400n],
                ])
            )
        ).toEqual({
            num: 3n,
            den: 7n,
        });
        // A row that realizes nothing does not bound the mint.
        expect(
            basketCoverage(
                fund([
                    [1_000n, 900n],
                    [50n, 0n],
                ])
            )
        ).toEqual({ num: 900n, den: 1_000n });
        // Never more than everything.
        expect(basketCoverage(fund([[100n, 120n]]))).toEqual({ num: 1n, den: 1n });
    });

    it('returns everything in a fund that has no shares yet', () => {
        expect(basketCoverage(fund([[7n, 1n]], 0n))).toEqual({ num: 1n, den: 1n });
        expect(basketCoverage(fund([]))).toEqual({ num: 1n, den: 1n });
    });

    it('matches the testnet buy it was measured on', () => {
        // 5Hddm3…KNm8, spec 472: least-covered netuid 453 at realizable/spot ≈ 0.0027013.
        // 0.002 τ bought a part the chain then valued at 5,262 rao.
        const coverage = { num: 27_013n, den: 10_000_000n };
        const estimate = buyReturnRao(2_000_000n, coverage);
        expect(estimate).toBe(5_403n);
        expect(estimate).toBeGreaterThanOrEqual(5_262n);
        expect(coverBlocks(coverage)).toBe(true);
        expect(coverPercentText(coverage)).toBe('0.27%');
    });

    it('rounds the estimate to the nearest rao', () => {
        expect(buyReturnRao(10n, { num: 1n, den: 4n })).toBe(3n); // 2.5 → 3
        expect(buyReturnRao(9n, { num: 1n, den: 4n })).toBe(2n); // 2.25 → 2
        expect(buyReturnRao(7n, { num: 1n, den: 1n })).toBe(7n);
    });

    it('blocks below half and warns below 99%, on the exact fraction', () => {
        expect(coverBlocks({ num: 1n, den: 2n })).toBe(false);
        expect(coverBlocks({ num: 499n, den: 1_000n })).toBe(true);
        expect(coverWarns({ num: 99n, den: 100n })).toBe(false);
        expect(coverWarns({ num: 989n, den: 1_000n })).toBe(true);
    });

    it('stops a buy whose share fell more than 1% of the one shown, on the exact fraction', () => {
        // Shown 98.21%; 99% of it is exactly 97.2279%.
        const shown = { num: 9_821n, den: 10_000n };
        expect(coverageDropped(shown, shown)).toBe(false);
        expect(coverageDropped(shown, { num: 972_279n, den: 1_000_000n })).toBe(false);
        expect(coverageDropped(shown, { num: 972_278n, den: 1_000_000n })).toBe(true);
        // A share that rose, and the same share over another denominator, never stop it.
        expect(coverageDropped(shown, { num: 1n, den: 1n })).toBe(false);
        expect(coverageDropped(shown, { num: 19_642n, den: 20_000n })).toBe(false);
    });

    it('names the share without claiming nothing or everything', () => {
        expect(coverPercentText({ num: 1n, den: 1n })).toBe('100%');
        expect(coverPercentText({ num: 93n, den: 100n })).toBe('93%');
        expect(coverPercentText({ num: 9_996n, den: 10_000n })).toBe('99%');
        expect(coverPercentText({ num: 1n, den: 1_000_000n })).toBe('< 0.01%');
        expect(coverPercentText({ num: 5n, den: 1_000n })).toBe('0.50%');
    });

    it('turns a buy away from a basket that keeps most of it', () => {
        const check = {
            summary: fund([[1_000n, 300n]]),
            queue: [],
            deferredRows: 0,
            onRoot: true,
            seeding: false,
            coldkeySwap: false,
            exit: { alreadyStaking: true, stakingHotkeys: 1, single: true, claimAll: true },
        } as unknown as BasketBuyCheck;
        expect(buyAdmission({ check, amountRao: 5n, minimumRao: 1n, maximumRao: 10n }).block).toBe(
            'poor-cover'
        );
    });
});

describe('buyAdmission', () => {
    const check = (
        over: Partial<BasketBuyCheck> & { exit?: Partial<BasketBuyCheck['exit']> } = {}
    ) =>
        ({
            summary: decodeBasketSummary(LIVE_SUMMARY),
            queue: [],
            deferredRows: 0,
            onRoot: true,
            seeding: false,
            coldkeySwap: false,
            ...over,
            exit: {
                single: true,
                claimAll: true,
                claimAllNow: true,
                stakingHotkeys: 3,
                alreadyStaking: false,
                ...over.exit,
            },
        }) as BasketBuyCheck;
    const admit = (c: BasketBuyCheck, amountRao = RAO) =>
        buyAdmission({ check: c, amountRao, minimumRao: 2_000_000n, maximumRao: 2n * RAO });

    it('lets a buy through when everything holds', () => {
        expect(admit(check())).toEqual({ block: null, claimAllBreaks: false });
    });

    it('refuses in the order the chain would, the fee-burning cases first', () => {
        expect(admit(check({ coldkeySwap: true, seeding: true, onRoot: false })).block).toBe(
            'coldkey-swap'
        );
        expect(admit(check({ seeding: true, onRoot: false })).block).toBe('seeding');
        expect(admit(check({ onRoot: false })).block).toBe('not-root');
        expect(admit(check({ exit: { stakingHotkeys: MAX_STAKING_HOTKEYS } as never })).block).toBe(
            'too-many-validators'
        );
        expect(admit(check({ exit: { single: false, claimAll: false } as never })).block).toBe(
            'no-exit'
        );
        // A row queued on SN99, which the fund does not hold: settled by the chain first.
        const unsettled = { queue: [{ netuid: 99, alphaRao: 1n }] };
        expect(
            admit(check({ ...unsettled, exit: { single: false, claimAll: false } as never })).block
        ).toBe('no-exit');
        expect(admit(check(unsettled), 2_000_000n - 1n).block).toBe('dividends-settling');
        expect(admit(check(), 2_000_000n - 1n).block).toBe('below-minimum');
        expect(admit(check(), 2n * RAO + 1n).block).toBe('over-balance');
    });

    it('lets a validator already staked with in at the cap: the list does not grow', () => {
        expect(
            admit(
                check({
                    exit: { stakingHotkeys: MAX_STAKING_HOTKEYS, alreadyStaking: true } as never,
                })
            ).block
        ).toBeNull();
    });

    it('takes the exact limits: the minimum and the maximum themselves pass', () => {
        expect(admit(check(), 2_000_000n).block).toBeNull();
        expect(admit(check(), 2n * RAO).block).toBeNull();
    });

    it('warns, not blocks, when only the coldkey-wide claim would stop fitting', () => {
        expect(admit(check({ exit: { claimAll: false } as never }))).toEqual({
            block: null,
            claimAllBreaks: true,
        });
        // Refused already before the buy: the buy takes nothing away, so nothing is said.
        expect(admit(check({ exit: { claimAll: false, claimAllNow: false } as never }))).toEqual({
            block: null,
            claimAllBreaks: false,
        });
        // With no single claim either, there is no way out: blocked.
        expect(admit(check({ exit: { single: false, claimAll: false } as never })).block).toBe(
            'no-exit'
        );
    });
});

describe('basketBuyResult', () => {
    const event = (data: string[], method = 'BasketStakedIn') => ({
        section: 'subtensorModule',
        method,
        data,
    });
    const buy = { coldkey: COLDKEY, hotkey: LIVE_HOTKEY, amountRao: 1_500_000_000n };

    it('reads this buy from its event, to the rao', () => {
        expect(
            basketBuyResult(
                [
                    event(['x'], 'StakeAdded'),
                    event([LIVE_HOTKEY, COLDKEY, '1500000000', '1487771312', '53412']),
                ],
                buy
            )
        ).toEqual({ taoRao: 1_500_000_000n, valueRao: 1_487_771_312n, shares: 53_412n });
    });

    it('matches accounts by key, whatever prefix the event was written with', () => {
        const generic = encodeAddress(decodeAddress(COLDKEY), 0);
        expect(
            basketBuyResult([event([LIVE_HOTKEY, generic, '1500000000', '1', '1'])], buy)
        ).not.toBeNull();
    });

    it('is not another account’s, validator’s or amount’s event', () => {
        expect(
            basketBuyResult([event([LIVE_HOTKEY, OTHER, '1500000000', '1', '1'])], buy)
        ).toBeNull();
        expect(basketBuyResult([event([OTHER, COLDKEY, '1500000000', '1', '1'])], buy)).toBeNull();
        expect(
            basketBuyResult([event([LIVE_HOTKEY, COLDKEY, '1500000001', '1', '1'])], buy)
        ).toBeNull();
        expect(basketBuyResult([event([LIVE_HOTKEY, COLDKEY, '1.5', '1', '1'])], buy)).toBeNull();
        expect(basketBuyResult([], buy)).toBeNull();
    });
});
