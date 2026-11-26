import {
    buildBatchEntries,
    computeMaxInputRao,
    getEligiblePositions,
    isDustPosition,
    isFullExit,
    ownMaxInputRao,
    sweepKeepRao,
    totalEligibleAlphaRao,
    type SwapPositionEntry,
} from '../swap/positions';

const TAO = 1_000_000_000n;
const MIN_STAKE = TAO / 1000n; // 0.001 TAO

/** Price 1:1 keeps the arithmetic readable; ordering is unaffected by the rate. */
const pos = (hotkey: string, alpha: bigint, netuid = 5, taoValue = alpha): SwapPositionEntry => ({
    netuid,
    hotkey,
    alphaRao: alpha,
    taoValueRao: taoValue,
});

describe('a move within one subnet', () => {
    it('never draws from the validator it is moving to', () => {
        // The batch is atomic and a self-move inside it makes the chain refuse the whole
        // thing, so consolidating onto a validator the account already uses would move nothing.
        const positions: SwapPositionEntry[] = [
            { netuid: 5, hotkey: 'dest', alphaRao: 5n * TAO, taoValueRao: 5n * TAO },
            { netuid: 5, hotkey: 'a', alphaRao: 2n * TAO, taoValueRao: 2n * TAO },
        ];
        const plan = buildBatchEntries({
            positions,
            netuid: 5,
            requestedRao: 7n * TAO,
            minStakeRao: MIN_STAKE,
            excludeHotkey: 'dest',
        });
        expect(plan.entries).toEqual([{ hotkey: 'a', amountRao: 2n * TAO }]);
    });
});

describe('a position with no price', () => {
    // A custom RPC has no price feed, and every network has a first second without one.
    // Valuing an unpriced holding at zero would call it dust and refuse the sale outright.
    const unpriced = { netuid: 5, hotkey: 'a', alphaRao: 10n * TAO, taoValueRao: null };

    it('is not dust, because nothing is known about what it is worth', () => {
        expect(isDustPosition(unpriced, TAO)).toBe(false);
    });

    it('can still be sold', () => {
        const plan = buildBatchEntries({
            positions: [unpriced],
            netuid: 5,
            requestedRao: TAO,
            minStakeRao: TAO,
        });
        expect(plan.entries).toEqual([{ hotkey: 'a', amountRao: TAO }]);
        // No price, so no way to tell whether the remainder is dust — and no rounding a
        // partial sale up to the whole position on a guess.
        expect(plan.roundedUpToAvoidDust).toBe(false);
    });

    it('is ordered by its alpha when there is nothing to value it by', () => {
        const big = { netuid: 5, hotkey: 'big', alphaRao: 9n * TAO, taoValueRao: null };
        const small = { netuid: 5, hotkey: 'small', alphaRao: TAO, taoValueRao: null };
        const plan = buildBatchEntries({
            positions: [big, small],
            netuid: 5,
            requestedRao: 2n * TAO,
            minStakeRao: null,
        });
        expect(plan.entries[0].hotkey).toBe('small');
    });
});

describe('isDustPosition', () => {
    it('is below the chain minimum', () => {
        expect(isDustPosition(pos('a', MIN_STAKE - 1n), MIN_STAKE)).toBe(true);
        expect(isDustPosition(pos('a', MIN_STAKE), MIN_STAKE)).toBe(false);
    });

    it('cannot judge without a threshold', () => {
        expect(isDustPosition(pos('a', 1n), null)).toBe(false);
    });
});

describe('getEligiblePositions', () => {
    const positions = [
        pos('a', 5n * TAO),
        pos('b', MIN_STAKE - 1n),
        pos('c', 0n),
        pos('d', 3n * TAO, 9),
    ];

    it('keeps only the requested subnet', () => {
        expect(getEligiblePositions(positions, 5, MIN_STAKE).map(p => p.hotkey)).toEqual(['a']);
    });

    it('drops dust and empty holdings', () => {
        const eligible = getEligiblePositions(positions, 5, MIN_STAKE);
        expect(eligible.some(p => p.hotkey === 'b')).toBe(false);
        expect(eligible.some(p => p.hotkey === 'c')).toBe(false);
    });

    it('can exclude a validator, for a same-subnet move', () => {
        expect(
            getEligiblePositions([pos('a', TAO), pos('b', TAO)], 5, MIN_STAKE, 'a').map(
                p => p.hotkey
            )
        ).toEqual(['b']);
    });

    it('returns nothing without a subnet', () => {
        expect(getEligiblePositions(positions, null, MIN_STAKE)).toEqual([]);
    });
});

describe('isFullExit', () => {
    it('is true when the request covers everything', () => {
        expect(isFullExit(10n * TAO, 10n * TAO)).toBe(true);
        expect(isFullExit(11n * TAO, 10n * TAO)).toBe(true);
    });

    it('is false for a partial request, and for nothing to sell', () => {
        expect(isFullExit(9n * TAO, 10n * TAO)).toBe(false);
        expect(isFullExit(10n * TAO, 0n)).toBe(false);
    });
});

describe('buildBatchEntries', () => {
    const positions = [pos('big', 10n * TAO), pos('small', 1n * TAO), pos('mid', 4n * TAO)];

    it('fills smallest first', () => {
        const plan = buildBatchEntries({
            positions,
            netuid: 5,
            requestedRao: 6n * TAO,
            minStakeRao: MIN_STAKE,
        });
        expect(plan.entries.map(e => e.hotkey)).toEqual(['small', 'mid', 'big']);
        expect(plan.entries[0].amountRao).toBe(1n * TAO);
        expect(plan.entries[1].amountRao).toBe(4n * TAO);
        expect(plan.entries[2].amountRao).toBe(1n * TAO);
        expect(plan.actualTotalRao).toBe(6n * TAO);
        expect(plan.roundedUpToAvoidDust).toBe(false);
    });

    it('closes small positions whole and takes the remainder from the largest', () => {
        const plan = buildBatchEntries({
            positions,
            netuid: 5,
            requestedRao: 2n * TAO,
            minStakeRao: MIN_STAKE,
        });
        expect(plan.entries.map(e => e.hotkey)).toEqual(['small', 'mid']);
        expect(plan.entries[1].amountRao).toBe(1n * TAO);
        expect(plan.actualTotalRao).toBe(2n * TAO);
    });

    it('takes a position whole when the remainder would leave dust behind', () => {
        // Asking for all but half the minimum stake off the single position.
        const single = [pos('only', 5n * TAO)];
        const requested = 5n * TAO - MIN_STAKE / 2n;
        const plan = buildBatchEntries({
            positions: single,
            netuid: 5,
            requestedRao: requested,
            minStakeRao: MIN_STAKE,
        });
        expect(plan.roundedUpToAvoidDust).toBe(true);
        expect(plan.actualTotalRao).toBe(5n * TAO);
        expect(plan.actualTotalRao).toBeGreaterThan(requested);
        // The overshoot is bounded by the minimum stake, by construction.
        expect(plan.actualTotalRao - requested).toBeLessThan(MIN_STAKE);
    });

    it('leaves a healthy remainder alone', () => {
        const single = [pos('only', 5n * TAO)];
        const plan = buildBatchEntries({
            positions: single,
            netuid: 5,
            requestedRao: 1n * TAO,
            minStakeRao: MIN_STAKE,
        });
        expect(plan.roundedUpToAvoidDust).toBe(false);
        expect(plan.actualTotalRao).toBe(1n * TAO);
    });

    it('returns every position when the request covers the lot', () => {
        const plan = buildBatchEntries({
            positions,
            netuid: 5,
            requestedRao: 100n * TAO,
            minStakeRao: MIN_STAKE,
        });
        expect(plan.entries).toHaveLength(3);
        expect(plan.actualTotalRao).toBe(15n * TAO);
        expect(plan.roundedUpToAvoidDust).toBe(false);
    });

    it('handles a single position', () => {
        const plan = buildBatchEntries({
            positions: [pos('only', 3n * TAO)],
            netuid: 5,
            requestedRao: 2n * TAO,
            minStakeRao: MIN_STAKE,
        });
        expect(plan.entries).toEqual([{ hotkey: 'only', amountRao: 2n * TAO }]);
    });

    it('has nothing to do when every position is dust', () => {
        const plan = buildBatchEntries({
            positions: [pos('a', MIN_STAKE - 1n), pos('b', MIN_STAKE - 2n)],
            netuid: 5,
            requestedRao: TAO,
            minStakeRao: MIN_STAKE,
        });
        expect(plan.entries).toEqual([]);
        expect(plan.actualTotalRao).toBe(0n);
    });

    it('has nothing to do for a zero request', () => {
        expect(
            buildBatchEntries({ positions, netuid: 5, requestedRao: 0n, minStakeRao: MIN_STAKE })
                .entries
        ).toEqual([]);
    });

    it('orders deterministically when two positions are the same size', () => {
        const plan = buildBatchEntries({
            positions: [pos('b', 2n * TAO), pos('a', 2n * TAO)],
            netuid: 5,
            requestedRao: 3n * TAO,
            minStakeRao: MIN_STAKE,
        });
        expect(plan.entries.map(e => e.hotkey)).toEqual(['a', 'b']);
    });

    it('values the leftover at the position own rate, not one to one', () => {
        // Alpha worth half a TAO each: 4 alpha is 2 TAO of value.
        const cheap = pos('cheap', 4n * TAO, 5, 2n * TAO);
        const plan = buildBatchEntries({
            positions: [cheap],
            netuid: 5,
            requestedRao: 4n * TAO - 1n,
            minStakeRao: MIN_STAKE,
        });
        expect(plan.roundedUpToAvoidDust).toBe(true);
        expect(plan.actualTotalRao).toBe(4n * TAO);
    });
});

describe('totalEligibleAlphaRao and computeMaxInputRao', () => {
    it('sums exact rao', () => {
        expect(totalEligibleAlphaRao([pos('a', TAO), pos('b', 2n * TAO)])).toBe(3n * TAO);
    });

    it('subtracts the fee from the balance', () => {
        expect(computeMaxInputRao(10n * TAO, TAO)).toBe(9n * TAO);
    });

    it('never returns a negative', () => {
        expect(computeMaxInputRao(TAO, 5n * TAO)).toBe(0n);
    });

    it('treats an unknown fee as zero rather than guessing', () => {
        expect(computeMaxInputRao(10n * TAO, null)).toBe(10n * TAO);
    });
});

describe('buildBatchEntries with a chosen position', () => {
    const a = pos('a', TAO);
    const b = pos('b', 5n * TAO);

    it('draws only from the chosen position, never from the smallest one', () => {
        const plan = buildBatchEntries({
            positions: [a, b],
            netuid: 5,
            requestedRao: TAO / 2n,
            minStakeRao: MIN_STAKE,
            onlyHotkey: 'b',
        });
        expect(plan.entries).toEqual([{ hotkey: 'b', amountRao: TAO / 2n }]);
    });

    it('caps at the chosen position instead of spilling into the others', () => {
        const plan = buildBatchEntries({
            positions: [a, b],
            netuid: 5,
            requestedRao: 3n * TAO,
            minStakeRao: MIN_STAKE,
            onlyHotkey: 'a',
        });
        expect(plan.entries).toEqual([{ hotkey: 'a', amountRao: TAO }]);
        expect(plan.actualTotalRao).toBe(TAO);
    });

    it('is empty when the chosen position is not eligible', () => {
        const plan = buildBatchEntries({
            positions: [a, b],
            netuid: 5,
            requestedRao: TAO,
            minStakeRao: MIN_STAKE,
            onlyHotkey: 'zzz',
        });
        expect(plan.entries).toEqual([]);
    });

    it('still fills across every position when no choice is given', () => {
        const plan = buildBatchEntries({
            positions: [a, b],
            netuid: 5,
            requestedRao: 2n * TAO,
            minStakeRao: MIN_STAKE,
        });
        expect(plan.entries.map(entry => entry.hotkey)).toEqual(['a', 'b']);
    });
});

describe('locked stake batch caps', () => {
    const run = (
        positions: SwapPositionEntry[],
        requestedRao: bigint,
        caps: Parameters<typeof buildBatchEntries>[0]['caps']
    ) => buildBatchEntries({ positions, netuid: 5, requestedRao, minStakeRao: null, caps });
    it('applies collateral and headroom after both selection filters', () => {
        const positions = [pos('excluded', 1n), pos('a', 7n), pos('b', 8n)];
        expect(
            buildBatchEntries({
                positions,
                netuid: 5,
                requestedRao: 15n,
                minStakeRao: null,
                excludeHotkey: 'excluded',
                onlyHotkey: 'b',
                caps: {
                    perHotkeyCollateral: new Map([['b', 2n]]),
                    subnetHeadroomRao: 5n,
                },
            })
        ).toMatchObject({ entries: [{ hotkey: 'b', amountRao: 5n }], actualTotalRao: 5n });
    });
    it('keeps the gross full-take fast path inside both caps', () => {
        expect(
            run([pos('a', 7n), pos('b', 8n)], 15n, {
                perHotkeyCollateral: new Map([['a', 2n]]),
                subnetHeadroomRao: 10n,
            })
        ).toMatchObject({
            entries: [
                { hotkey: 'a', amountRao: 5n },
                { hotkey: 'b', amountRao: 5n },
            ],
            actualTotalRao: 10n,
        });
    });
    it('drops a sub-floor partial tail when earlier caps have no room', () => {
        expect(
            run([pos('a', 7n), pos('b', 8n)], 10n, { minEntryRao: 4n, subnetHeadroomRao: 10n })
        ).toMatchObject({ entries: [{ hotkey: 'a', amountRao: 7n }], actualTotalRao: 7n });
    });
    it('keeps a sub-floor full take and drops a collateral-capped partial of the same size', () => {
        expect(run([pos('a', 3n)], 3n, { minEntryRao: 4n }).actualTotalRao).toBe(3n);
        expect(
            run([pos('a', 5n)], 5n, { minEntryRao: 4n, perHotkeyCollateral: new Map([['a', 2n]]) })
                .actualTotalRao
        ).toBe(0n);
    });
    it('does not round dust beyond headroom or per-hotkey collateral', () => {
        for (const caps of [
            { subnetHeadroomRao: 9n },
            { perHotkeyCollateral: new Map([['a', 1n]]) },
        ]) {
            expect(
                buildBatchEntries({
                    positions: [pos('a', 10n)],
                    netuid: 5,
                    requestedRao: 9n,
                    minStakeRao: 2n,
                    caps,
                })
            ).toMatchObject({ actualTotalRao: 9n, roundedUpToAvoidDust: false });
        }
    });
    it('matches a BigInt oracle above 2^53 without exceeding any cap', () => {
        const gross = 9_007_199_254_740_993n;
        for (const lock of [0n, 1n, gross / 2n, gross])
            for (const collateral of [0n, 3n, gross]) {
                const headroom = gross - lock;
                const expected = gross - collateral < headroom ? gross - collateral : headroom;
                expect(
                    run([pos('a', gross)], gross, {
                        subnetHeadroomRao: headroom,
                        perHotkeyCollateral: new Map([['a', collateral]]),
                    }).actualTotalRao
                ).toBe(expected);
            }
    });
});

it('rounds a dusty partial toward full stake only as far as both caps allow', () => {
    for (const caps of [{ subnetHeadroomRao: 9n }, { perHotkeyCollateral: new Map([['a', 1n]]) }]) {
        expect(
            buildBatchEntries({
                positions: [pos('a', 10n)],
                netuid: 5,
                requestedRao: 8n,
                minStakeRao: 3n,
                caps,
            })
        ).toMatchObject({
            entries: [{ hotkey: 'a', amountRao: 9n }],
            actualTotalRao: 9n,
            roundedUpToAvoidDust: true,
        });
    }
});

describe('the most the own key can put in', () => {
    it('waits for what it can spend and for the fee, and never counts either as zero', () => {
        expect(ownMaxInputRao(null, 1n)).toBeNull();
        expect(ownMaxInputRao(1n, null)).toBeNull();
        expect(ownMaxInputRao(null, null)).toBeNull();
    });

    it('is free less what stays less the fee, to the rao', () => {
        // Figures read off Testnet: a stake of this size left exactly the 500 rao behind.
        expect(ownMaxInputRao(699_812_085n - 500n, 945_089n)).toBe(698_866_496n);
        // Worked out by hand, on figures past a float's reach.
        expect(ownMaxInputRao(2n ** 63n - 1n - 500n, 2n ** 53n + 1n)).toBe(
            9_214_364_837_600_034_314n
        );
    });

    it('is nothing when the fee takes it all', () => {
        expect(ownMaxInputRao(5n, 5n)).toBe(0n);
        expect(ownMaxInputRao(0n, 1n)).toBe(0n);
    });
});

/**
 * The chain sweeps what an unstake leaves behind when it is worth less than the nominator
 * minimum, and erases it — with its lock, for no TAO — where part of it is locked. The
 * figures are those of the chain's own run (subtensor `origin/main`, a nominator with 0.1
 * alpha locked, price 0.1 TAO per alpha, minimum 0.02 TAO = 0.2 alpha):
 *   lock 0.1 alpha, sell everything free  -> leftover erased, lock gone, 0.00999 TAO lost
 *   lock 0.5 alpha, sell everything free  -> leftover kept, lock kept
 *   lock 0.1 alpha, sell 0.3 alpha less   -> leftover 0.4 alpha kept, lock kept
 */
describe('a leftover the chain would erase', () => {
    const ALPHA = TAO;
    const PRICE_FLOOR = TAO / 10n; // 0.1 TAO per alpha
    const guard = { minRao: TAO / 50n, priceFloorRao: PRICE_FLOOR }; // 0.02 TAO
    const KEEP = (2n * ALPHA) / 10n; // 0.2 alpha
    const one = pos('a', 500n * ALPHA);
    const caps = (lockedRao: bigint, sweepGuard?: typeof guard) => ({
        subnetHeadroomRao: one.alphaRao - lockedRao,
        sweepGuard,
    });
    const plan = (lockedRao: bigint, withGuard: boolean, requested?: bigint) =>
        buildBatchEntries({
            positions: [one],
            netuid: 5,
            requestedRao: requested ?? one.alphaRao - lockedRao,
            minStakeRao: null,
            caps: caps(lockedRao, withGuard ? guard : undefined),
        });

    it('keeps the least alpha worth the minimum at the floor price, rounded up', () => {
        expect(sweepKeepRao(guard)).toBe(KEEP);
        expect(sweepKeepRao({ minRao: 1n, priceFloorRao: 3n })).toBe(333_333_334n);
        expect(sweepKeepRao({ minRao: TAO / 50n, priceFloorRao: TAO })).toBe(TAO / 50n);
        expect(sweepKeepRao({ minRao: 1n, priceFloorRao: null })).toBeNull();
        expect(sweepKeepRao({ minRao: 1n, priceFloorRao: 0n })).toBeNull();
    });

    it('without the guard MAX sells down to the locked remainder, as it did', () => {
        const entries = plan(ALPHA / 10n, false).entries;
        expect(entries).toEqual([{ hotkey: 'a', amountRao: 500n * ALPHA - ALPHA / 10n }]);
    });

    it('stops MAX at the minimum when the locked remainder is under it', () => {
        const result = plan(ALPHA / 10n, true);
        // Lock 0.1 alpha < 0.2: 0.2 alpha stays instead — the chain's run left that intact.
        expect(result.entries).toEqual([{ hotkey: 'a', amountRao: 500n * ALPHA - KEEP }]);
        expect(result.actualTotalRao).toBe(500n * ALPHA - KEEP);
    });

    it('leaves a remainder at or over the minimum alone', () => {
        const locked = (5n * ALPHA) / 10n; // 0.5 alpha, worth 0.05 TAO
        expect(plan(locked, true).entries).toEqual(plan(locked, false).entries);
        const exactly = KEEP;
        expect(plan(exactly, true).entries).toEqual(plan(exactly, false).entries);
        expect(plan(exactly - 1n, true).actualTotalRao).toBe(500n * ALPHA - KEEP);
    });

    it('does not touch a typed amount that already leaves the minimum', () => {
        const typed = 100n * ALPHA;
        expect(plan(ALPHA / 10n, true, typed).entries).toEqual([{ hotkey: 'a', amountRao: typed }]);
    });

    it('trims a typed amount whose leftover would fall under the minimum', () => {
        // 499.85 typed on a position of 500 with 0.1 locked: leftover 0.15 < 0.2.
        const typed = 500n * ALPHA - (15n * ALPHA) / 100n;
        expect(plan(ALPHA / 10n, true, typed).entries).toEqual([
            { hotkey: 'a', amountRao: 500n * ALPHA - KEEP },
        ]);
    });

    it('sells nothing from a position too small to leave the minimum behind', () => {
        const small = pos('s', ALPHA / 10n);
        const result = buildBatchEntries({
            positions: [small],
            netuid: 5,
            requestedRao: ALPHA / 20n,
            minStakeRao: null,
            caps: { subnetHeadroomRao: ALPHA / 20n, sweepGuard: guard },
        });
        expect(result.entries).toEqual([]);
        expect(result.actualTotalRao).toBe(0n);
    });

    it('sells nothing capped when no price floor guards the trade', () => {
        const result = buildBatchEntries({
            positions: [one],
            netuid: 5,
            requestedRao: one.alphaRao - ALPHA / 10n,
            minStakeRao: null,
            caps: {
                subnetHeadroomRao: one.alphaRao - ALPHA / 10n,
                sweepGuard: { minRao: guard.minRao, priceFloorRao: null },
            },
        });
        expect(result.entries).toEqual([]);
    });

    it('lets a position the chain lets go whole be rounded as before: its remainder is paid for', () => {
        // No lock: the cap is the whole position, the chain sells the small remainder and
        // pays TAO for it (the run's control, identical proceeds to selling it all).
        const result = buildBatchEntries({
            positions: [one],
            netuid: 5,
            requestedRao: one.alphaRao - ALPHA / 10n,
            minStakeRao: null,
            caps: { subnetHeadroomRao: one.alphaRao, sweepGuard: guard },
        });
        expect(result.entries).toEqual([{ hotkey: 'a', amountRao: one.alphaRao - ALPHA / 10n }]);
    });

    it('never tops a trimmed position back up with a later tail', () => {
        // A (10) gives 5 and keeps 5 = the minimum; B's 1 left of the headroom is under the
        // smallest call, and fits nowhere without breaking A's minimum: it is dropped.
        const result = buildBatchEntries({
            positions: [pos('a', 10n), pos('b', 100n)],
            netuid: 5,
            requestedRao: 6n,
            minStakeRao: null,
            caps: {
                subnetHeadroomRao: 6n,
                minEntryRao: 2n,
                sweepGuard: { minRao: 5n, priceFloorRao: TAO },
            },
        });
        expect(result.entries).toEqual([{ hotkey: 'a', amountRao: 5n }]);
        expect(result.actualTotalRao).toBe(5n);
    });

    it('moves what a trimmed position could not give to the next position', () => {
        // 100 and 200 alpha, 50 locked, available 250, keep 60: the 200 can give 140.
        const a = pos('a', 100n);
        const b = pos('b', 200n);
        const result = buildBatchEntries({
            positions: [a, b],
            netuid: 5,
            requestedRao: 250n,
            minStakeRao: null,
            caps: {
                subnetHeadroomRao: 250n,
                sweepGuard: { minRao: 60n, priceFloorRao: TAO },
            },
        });
        expect(result.entries).toEqual([
            { hotkey: 'a', amountRao: 100n },
            { hotkey: 'b', amountRao: 140n },
        ]);
        expect(result.actualTotalRao).toBe(240n);
    });
});
