import {
    isDustHolding,
    MIN_VISIBLE_STAKE_RAO,
    splitDustHoldings,
    visibleSubnetPositions,
    valueHoldingPositions,
    valueHoldings,
    type HoldingStake,
} from '../holdings-valuation';
import type { SpotPrices } from '../swap/spot-prices';
import { holdingWorthText } from '../swap/usd-mode';
import { USD_META } from '../fiat-currencies';
import { formatRaoDown } from '../swap/amount';

const RAO = 1_000_000_000n;

/** The swap form's formula before it moved here, kept as the oracle it must still match. */
function oldSwapPositions(stakes: readonly HoldingStake[], prices: Record<string, bigint>) {
    return stakes.map(item => {
        const priceRao = item.netuid === 0 ? RAO : prices[String(item.netuid)];
        const priced = priceRao !== undefined && priceRao > 0n;
        return {
            netuid: item.netuid,
            hotkey: item.hotkey,
            alphaRao: item.stakeRao,
            taoValueRao: priced ? (item.stakeRao * priceRao) / RAO : null,
        };
    });
}

/** A small deterministic generator, so the oracle sweeps many figures without flakiness. */
function lcg(seed: bigint): () => bigint {
    let state = seed;
    return () => {
        state = (state * 6364136223846793005n + 1442695040888963407n) % 2n ** 64n;
        return state;
    };
}

const spot = (
    rao: Record<string, bigint>,
    source: SpotPrices['source'] = Object.fromEntries(
        Object.keys(rao).map(netuid => [netuid, 'live' as const])
    )
): SpotPrices => ({ rao: { ...rao, '0': RAO }, source: { ...source, '0': 'live' } });

describe('valued positions', () => {
    it('are the swap form’s own, one for one: same order, no merging, no filtering', () => {
        const stakes: HoldingStake[] = [
            { netuid: 5, hotkey: 'a', stakeRao: 3_333_333_333n },
            { netuid: 0, hotkey: 'r', stakeRao: 7n },
            { netuid: 5, hotkey: 'a', stakeRao: 1n },
            { netuid: 9, hotkey: 'b', stakeRao: 500n },
            { netuid: 12, hotkey: 'c', stakeRao: 42n },
        ];
        const prices = { '5': 123_456_789n, '9': 0n };
        expect(valueHoldingPositions(stakes, prices)).toEqual(oldSwapPositions(stakes, prices));
    });

    it('floor every worth to the rao, against a BigInt oracle', () => {
        const random = lcg(7n);
        for (let i = 0; i < 500; i++) {
            const stakeRao = random() % 10n ** 16n;
            const priceRao = (random() % 10n ** 12n) + 1n;
            const [position] = valueHoldingPositions([{ netuid: 3, hotkey: 'h', stakeRao }], {
                '3': priceRao,
            });
            expect(position.taoValueRao).toBe((stakeRao * priceRao) / RAO);
        }
    });
});

describe('a wallet’s valuation', () => {
    const base = {
        // 1n: only a worthless holding counts as dust, so the maths pins below keep every
        // row visible; the dust rule itself is pinned in its own describe further down.
        minStakeRao: 1n as bigint | null,
        chainPricesObservedAt: 1_000,
        screenerObservedAt: 500,
        walletObservedAt: 2_000,
    };

    it('values a subnet as its whole alpha floored once, in first-appearance order', () => {
        const stakes: HoldingStake[] = [
            { netuid: 7, hotkey: 'a', stakeRao: 1n },
            { netuid: 0, hotkey: 'r', stakeRao: 2n * RAO },
            { netuid: 7, hotkey: 'b', stakeRao: 1n },
        ];
        // Half a TAO per alpha: each rao alone floors to nothing, together they make one.
        const valuation = valueHoldings({
            basketRao: 0n,
            ...base,
            unstakedRao: 5n * RAO,
            stakes,
            spot: spot({ '7': RAO / 2n }),
        });
        expect(valuation.subnets.map(row => row.netuid)).toEqual([7, 0]);
        expect(valuation.subnets[0]).toMatchObject({ alphaRao: 2n, taoValueRao: 1n });
        expect(valuation.subnets[0].positions.map(p => p.hotkey)).toEqual(['a', 'b']);
        expect(valuation.subnets[1]).toMatchObject({ alphaRao: 2n * RAO, taoValueRao: 2n * RAO });
        expect(valuation.totalRao).toBe(7n * RAO + 1n);
        expect(valuation.knownRao).toBe(7n * RAO + 1n);
    });

    it('matches the swap pickers’ worth of a subnet exactly', () => {
        const random = lcg(11n);
        for (let i = 0; i < 200; i++) {
            const stakes: HoldingStake[] = [1, 2, 3].map(n => ({
                netuid: 4,
                hotkey: `h${n}`,
                stakeRao: random() % 10n ** 15n,
            }));
            const priceRao = (random() % 10n ** 11n) + 1n;
            const valuation = valueHoldings({
                basketRao: 0n,
                ...base,
                unstakedRao: 0n,
                stakes,
                spot: spot({ '4': priceRao }),
            });
            const alpha = stakes.reduce((sum, stake) => sum + stake.stakeRao, 0n);
            // The picker's own line for the same holding, read through the picker's helper.
            expect(`${formatRaoDown(valuation.subnets[0].taoValueRao!)} τ`).toBe(
                holdingWorthText({
                    side: { kind: 'netuid', netuid: 4 },
                    rao: alpha,
                    usdRate: null,
                    fiat: USD_META,
                    priceRao,
                })
            );
        }
    });

    it('has no total while a holding has no price, and still counts what it can', () => {
        const valuation = valueHoldings({
            basketRao: 0n,
            ...base,
            unstakedRao: RAO,
            stakes: [
                { netuid: 8, hotkey: 'a', stakeRao: 10n * RAO },
                { netuid: 9, hotkey: 'b', stakeRao: 10n * RAO },
            ],
            spot: spot({ '8': RAO / 10n }),
        });
        expect(valuation.totalRao).toBeNull();
        expect(valuation.knownRao).toBe(2n * RAO);
        expect(valuation.subnets[1].taoValueRao).toBeNull();
        // A share of a partial total would overstate every row.
        expect(valuation.subnets.map(row => row.share)).toEqual([null, null]);
        expect(valuation.freeTaoShare).toBeNull();
    });

    it('rounds each share to the nearest tenth of a percent', () => {
        const valuation = valueHoldings({
            basketRao: 0n,
            ...base,
            unstakedRao: 999n,
            stakes: [{ netuid: 0, hotkey: 'r', stakeRao: 1001n }],
            spot: spot({}),
        });
        expect(valuation.subnets[0].share).toBe('50.1');
        expect(valuation.freeTaoShare).toBe('50.0');
        // Off the half: a third reads 33.3, never 33.4.
        const thirds = valueHoldings({
            basketRao: 0n,
            ...base,
            unstakedRao: 2n,
            stakes: [{ netuid: 0, hotkey: 'r', stakeRao: 1n }],
            spot: spot({}),
        });
        expect(thirds.subnets[0].share).toBe('33.3');
        expect(thirds.freeTaoShare).toBe('66.7');
    });

    it('adds up and shares out exactly, against a BigInt oracle', () => {
        const random = lcg(23n);
        const nearestTenths = (part: bigint, whole: bigint) =>
            (part * 2000n + whole) / (2n * whole);
        for (let i = 0; i < 300; i++) {
            const unstakedRao = random() % 10n ** 13n;
            const stakes: HoldingStake[] = [3, 0, 3, 5].map((netuid, n) => ({
                netuid,
                hotkey: `h${n}`,
                stakeRao: random() % 10n ** 13n,
            }));
            const prices = { '3': (random() % 10n ** 10n) + 1n, '5': (random() % 10n ** 10n) + 1n };
            const valuation = valueHoldings({
                basketRao: 0n,
                ...base,
                unstakedRao,
                stakes,
                spot: spot(prices),
            });
            const alphaOf = (netuid: number) =>
                stakes.filter(s => s.netuid === netuid).reduce((sum, s) => sum + s.stakeRao, 0n);
            const worth3 = (alphaOf(3) * prices['3']) / RAO;
            const worth5 = (alphaOf(5) * prices['5']) / RAO;
            const total = unstakedRao + worth3 + alphaOf(0) + worth5;
            expect(valuation.totalRao).toBe(total);
            if (total === 0n) continue;
            const tenths = nearestTenths(worth3, total);
            expect(valuation.subnets[0].share).toBe(`${tenths / 10n}.${tenths % 10n}`);
        }
    });

    it('needs no price for a subnet where nothing is held', () => {
        const valuation = valueHoldings({
            basketRao: 0n,
            ...base,
            unstakedRao: RAO,
            stakes: [{ netuid: 99, hotkey: 'a', stakeRao: 0n }],
            spot: spot({}),
        });
        expect(valuation.totalRao).toBe(RAO);
        expect(valuation.freeTaoShare).toBe('100.0');
        expect(valuation.pricesObservedAt).toBe(2_000);
    });

    it('has no share of an empty wallet', () => {
        const valuation = valueHoldings({
            ...base,
            basketRao: 0n,
            unstakedRao: 0n,
            stakes: [],
            spot: spot({}),
        });
        expect(valuation.totalRao).toBe(0n);
        expect(valuation.freeTaoShare).toBeNull();
        expect(valuation.subnets).toEqual([]);
    });

    describe('the root baskets', () => {
        const stakes: HoldingStake[] = [{ netuid: 3, hotkey: 'a', stakeRao: 2n * RAO }];
        const prices = spot({ '3': RAO / 4n });

        it('count in the total at exactly what a claim pays, with their own share', () => {
            const valuation = valueHoldings({
                ...base,
                unstakedRao: RAO,
                stakes,
                basketRao: 1_500_000_001n,
                spot: prices,
            });
            // 1 τ free + 0.5 τ of SN3 + the baskets, to the rao.
            expect(valuation.totalRao).toBe(RAO + RAO / 2n + 1_500_000_001n);
            expect(valuation.knownRao).toBe(valuation.totalRao);
            expect(valuation.basket).toEqual({ valueRao: 1_500_000_001n, share: '50.0' });
            expect(valuation.freeTaoShare).toBe('33.3');
        });

        it('unread, leave no honest total — and are not counted as zero', () => {
            const valuation = valueHoldings({
                ...base,
                unstakedRao: RAO,
                stakes,
                basketRao: null,
                spot: prices,
            });
            expect(valuation.totalRao).toBeNull();
            expect(valuation.knownRao).toBe(RAO + RAO / 2n);
            expect(valuation.basket).toBeNull();
            expect(valuation.freeTaoShare).toBeNull();
        });

        it('none held change nothing', () => {
            const without = valueHoldings({
                ...base,
                unstakedRao: RAO,
                stakes,
                basketRao: 0n,
                spot: prices,
            });
            expect(without.totalRao).toBe(RAO + RAO / 2n);
            expect(without.basket).toEqual({ valueRao: 0n, share: '0.0' });
        });
    });

    describe('when its prices were read', () => {
        const stakes: HoldingStake[] = [
            { netuid: 1, hotkey: 'a', stakeRao: RAO },
            { netuid: 2, hotkey: 'b', stakeRao: RAO },
        ];

        it('is the chain read for chain prices, live or previous', () => {
            const valuation = valueHoldings({
                basketRao: 0n,
                ...base,
                unstakedRao: 0n,
                stakes,
                spot: spot({ '1': RAO, '2': RAO }, { '1': 'live', '2': 'previous' }),
            });
            expect(valuation.pricesObservedAt).toBe(1_000);
        });

        it('is the oldest source when chain and backend prices mix', () => {
            const valuation = valueHoldings({
                basketRao: 0n,
                ...base,
                unstakedRao: 0n,
                stakes,
                spot: spot({ '1': RAO, '2': RAO }, { '1': 'live', '2': 'backend' }),
            });
            expect(valuation.pricesObservedAt).toBe(500);
        });

        it('stays unknown whichever order the unknown source comes in', () => {
            const valuation = valueHoldings({
                basketRao: 0n,
                ...base,
                screenerObservedAt: null,
                unstakedRao: 0n,
                stakes,
                spot: spot({ '1': RAO, '2': RAO }, { '1': 'backend', '2': 'live' }),
            });
            expect(valuation.pricesObservedAt).toBeNull();
        });

        it('is unknown for a price whose source is not known', () => {
            const valuation = valueHoldings({
                basketRao: 0n,
                ...base,
                unstakedRao: 0n,
                stakes: [{ netuid: 3, hotkey: 'a', stakeRao: RAO }],
                spot: { rao: { '3': RAO, '0': RAO }, source: { '0': 'live' } },
            });
            expect(valuation.pricesObservedAt).toBeNull();
        });

        it('is unknown when a source used has no read time', () => {
            const valuation = valueHoldings({
                basketRao: 0n,
                ...base,
                screenerObservedAt: null,
                unstakedRao: 0n,
                stakes,
                spot: spot({ '1': RAO, '2': RAO }, { '1': 'live', '2': 'backend' }),
            });
            expect(valuation.pricesObservedAt).toBeNull();
        });

        it('is the wallet read when no alpha needed a price: free TAO and Root only', () => {
            const valuation = valueHoldings({
                basketRao: 0n,
                ...base,
                chainPricesObservedAt: null,
                unstakedRao: RAO,
                stakes: [{ netuid: 0, hotkey: 'r', stakeRao: RAO }],
                spot: spot({}),
            });
            expect(valuation.pricesObservedAt).toBe(2_000);
        });
    });
});

describe('the display dust rule', () => {
    const MIN = 2_000_000n;

    it('hides by worth with a strict less-than, and never what it cannot value', () => {
        expect(isDustHolding({ alphaRao: 5n, taoValueRao: MIN - 1n }, MIN)).toBe(true);
        // The boundary itself is drawable: dust is strictly below the minimum.
        expect(isDustHolding({ alphaRao: 5n, taoValueRao: MIN }, MIN)).toBe(false);
        // Unpriced is unknown, not small — what cannot be valued cannot be dismissed.
        expect(isDustHolding({ alphaRao: 5n, taoValueRao: null }, MIN)).toBe(false);
    });

    it('falls back to the display floor while the chain minimum is unknown or zero', () => {
        const crumb = { alphaRao: 5n, taoValueRao: MIN_VISIBLE_STAKE_RAO - 1n };
        // Null (not read yet) and 0n (a chain quirk the cache keeps) both mean the floor:
        // dust must not flash in while the constant loads, nor when it reads as zero.
        expect(isDustHolding(crumb, null)).toBe(true);
        expect(isDustHolding(crumb, 0n)).toBe(true);
        expect(isDustHolding({ ...crumb, taoValueRao: MIN_VISIBLE_STAKE_RAO }, null)).toBe(false);
    });

    it('tells the float-indistinguishable apart exactly (BigInt oracle)', () => {
        const threshold = 2n ** 53n + 2n;
        // 2^53+1 and 2^53+2 collapse to one float; the rule must still split them.
        expect(isDustHolding({ alphaRao: 1n, taoValueRao: 2n ** 53n + 1n }, threshold)).toBe(true);
        expect(isDustHolding({ alphaRao: 1n, taoValueRao: 2n ** 53n + 2n }, threshold)).toBe(false);
    });

    it('splits without losing or reordering anything', () => {
        const items = [
            { alphaRao: 1n, taoValueRao: 1n },
            { alphaRao: 2n, taoValueRao: MIN },
            { alphaRao: 3n, taoValueRao: null },
            { alphaRao: 4n, taoValueRao: MIN - 1n },
        ];
        const { visible, dust } = splitDustHoldings(items, MIN);
        expect(visible).toEqual([items[1], items[2]]);
        expect(dust).toEqual([items[0], items[3]]);
    });

    it('judges swap visibility on a subnet’s whole holding, like the wallet rows', () => {
        const half = { alphaRao: 4n * RAO, taoValueRao: 1_000_000n };
        const positions = [
            // Two half-dust positions on one subnet: together they clear the minimum,
            // so BOTH stay — the wallet shows this subnet, the pickers must agree.
            { netuid: 7, hotkey: 'a', ...half },
            { netuid: 7, hotkey: 'b', ...half },
            // A lone crumb on another subnet: its whole holding is dust, it goes.
            { netuid: 11, hotkey: 'c', alphaRao: 1n, taoValueRao: 1n },
            // Unpriced cannot be judged, so it is kept.
            { netuid: 13, hotkey: 'd', alphaRao: 5n, taoValueRao: null },
        ];
        const visible = visibleSubnetPositions(positions, 2_000_000n);
        expect(visible.map(p => `${p.netuid}:${p.hotkey}`)).toEqual(['7:a', '7:b', '13:d']);
    });

    it('keeps dust in every total while the drawn rows leave it out — Root included', () => {
        const valuation = valueHoldings({
            basketRao: 0n,
            minStakeRao: MIN,
            unstakedRao: 5n * RAO,
            stakes: [
                // Root values one for one: 5 rao of alpha is 5 rao of TAO — dust by worth.
                { netuid: 0, hotkey: 'r', stakeRao: 5n },
                // 0.001 alpha at 500 TAO/alpha is 0.5 TAO: small count, real worth, drawn.
                { netuid: 9, hotkey: 'a', stakeRao: 1_000_000n },
                // A whole lot of alpha worth almost nothing: dust by worth, hidden.
                { netuid: 11, hotkey: 'b', stakeRao: 100n * RAO },
            ],
            spot: spot({ '9': 500n * RAO, '11': 1n }),
            chainPricesObservedAt: 1_000,
            screenerObservedAt: 500,
            walletObservedAt: 2_000,
        });
        expect(valuation.subnets.map(row => row.netuid)).toEqual([9]);
        expect(valuation.dustSubnets.map(row => row.netuid)).toEqual([0, 11]);
        // The totals never shrink for being tidy: 5 TAO free + 0.5 TAO + 5 rao + 100 rao.
        expect(valuation.totalRao).toBe(5n * RAO + RAO / 2n + 5n + 100n);
        expect(valuation.knownRao).toBe(valuation.totalRao);
        // The full position list keeps feeding batches and CTA untouched.
        expect(valuation.positions.map(p => p.netuid)).toEqual([0, 9, 11]);
    });
});
