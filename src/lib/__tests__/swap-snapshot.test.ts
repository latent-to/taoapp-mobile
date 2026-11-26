import { LIMIT_PRICE_NONE } from '../swap/limit-price';
import { buildSwapRoute } from '../swap/route';
import { FREE_TAO_SIDE, netuidSide } from '../swap/sides';
import {
    allowsPartialFill,
    buildSwapSnapshot,
    canFreezeSnapshot,
    isSnapshotStale,
    planSwapCalls,
    relayTermsMatch,
    routedRelayTermsMatch,
    snapshotComparison,
    swapStandInCall,
    type BuildSnapshotInput,
    type SnapshotComparison,
} from '../swap/snapshot';
import { ROOT_NETUID } from '../swap/types';

const TAO = 1_000_000_000n;

const baseInput = (overrides: Partial<BuildSnapshotInput> = {}): BuildSnapshotInput => ({
    route: buildSwapRoute({ source: FREE_TAO_SIDE, dest: netuidSide(5) })!,
    source: FREE_TAO_SIDE,
    dest: netuidSide(5),
    amountRao: TAO,
    actualTotalRao: TAO,
    outputRao: 2n * TAO,
    limitPriceRao: '505000000',
    slippagePercent: 0.3,
    allowPartial: true,
    mevMode: 'external',
    address: 'account-a',
    hotkey: 'source-hotkey',
    destHotkey: '',
    batchEntries: [{ hotkey: 'a', amountRao: TAO }],
    feeRao: TAO / 1000n,
    quoteKey: 'key-1',
    now: 1000,
    ...overrides,
});

const comparisonFrom = (input: BuildSnapshotInput): SnapshotComparison => ({
    source: input.source,
    dest: input.dest,
    amountRao: input.amountRao,
    slippagePercent: input.slippagePercent,
    limitPriceRao: input.limitPriceRao ?? LIMIT_PRICE_NONE,
    allowPartial: input.allowPartial,
    mevMode: input.mevMode,
    address: input.address,
    hotkey: input.hotkey,
    destHotkey: input.destHotkey,
    quoteKey: input.quoteKey,
    actualTotalRao: input.actualTotalRao,
    fullExit: Boolean(input.fullExit),
    batchEntries: input.batchEntries,
    relay: input.mevMode === 'external' ? (input.relay ?? null) : null,
    personalRelay: input.mevMode === 'personal' ? (input.personalRelay ?? null) : null,
    feeKey: input.feeKey ?? '',
    feeComponents: input.feeComponents ?? [],
});

describe('buildSwapSnapshot', () => {
    it('records the trade as it stands', () => {
        const snapshot = buildSwapSnapshot(baseInput());
        expect(snapshot.operation).toBe('stake');
        expect(snapshot.amountRao).toBe(TAO);
        expect(snapshot.limitPriceRao).toBe('505000000');
        expect(snapshot.allowPartial).toBe(true);
        expect(snapshot.takenAt).toBe(1000);
    });

    it('records the sentinel when the route carries no price guard', () => {
        const route = buildSwapRoute({ source: FREE_TAO_SIDE, dest: netuidSide(ROOT_NETUID) })!;
        const snapshot = buildSwapSnapshot(
            baseInput({ route, dest: netuidSide(ROOT_NETUID), limitPriceRao: '505000000' })
        );
        expect(snapshot.limitPriceRao).toBe(LIMIT_PRICE_NONE);
    });

    it('forces allow-partial off on a route that cannot honour it', () => {
        const route = buildSwapRoute({ source: FREE_TAO_SIDE, dest: netuidSide(ROOT_NETUID) })!;
        expect(
            buildSwapSnapshot(
                baseInput({ route, dest: netuidSide(ROOT_NETUID), allowPartial: true })
            ).allowPartial
        ).toBe(false);
    });

    it('copies the batch entries rather than aliasing them', () => {
        const entries = [{ hotkey: 'a', amountRao: TAO }];
        const snapshot = buildSwapSnapshot(baseInput({ batchEntries: entries }));
        entries[0].amountRao = 999n;
        expect(snapshot.batchEntries[0].amountRao).toBe(TAO);
    });

    it('records a hand-entered limit price rather than the derived one', () => {
        // The override is what the user asked for; reading the derived value here would
        // make the "Limit price" mode change nothing about what is signed.
        const snapshot = buildSwapSnapshot(baseInput({ limitPriceRao: '777000000' }));
        expect(snapshot.limitPriceRao).toBe('777000000');
    });

    it('carries the route it was reviewed on, so signing cannot consult a newer one', () => {
        // A validator resolving a moment after the slide starts can turn a reviewed swap
        // into a move between the review and the extrinsic being built.
        const input = baseInput();
        expect(buildSwapSnapshot(input).route).toBe(input.route);
    });

    it('records whether this is a full exit, so signing does not re-derive it', () => {
        expect(buildSwapSnapshot(baseInput({ fullExit: true })).fullExit).toBe(true);
        expect(buildSwapSnapshot(baseInput()).fullExit).toBe(false);
    });

    it('drops MEV on a route with no pool to protect', () => {
        // Root has no AMM, so shielding it buys nothing and still pays for the wrapper.
        const rootRoute = buildSwapRoute({ source: FREE_TAO_SIDE, dest: netuidSide(ROOT_NETUID) })!;
        expect(
            buildSwapSnapshot(
                baseInput({ route: rootRoute, dest: netuidSide(ROOT_NETUID), mevMode: 'external' })
            ).mevMode
        ).toBe('off');
        // A subnet trade keeps it, and keeps *which* protection it asked for.
        expect(buildSwapSnapshot(baseInput({ mevMode: 'direct' })).mevMode).toBe('direct');
    });

    it('never promises a partial fill on a full exit', () => {
        const sellRoute = buildSwapRoute({ source: netuidSide(5), dest: FREE_TAO_SIDE })!;
        const snapshot = buildSwapSnapshot(
            baseInput({
                route: sellRoute,
                source: netuidSide(5),
                dest: FREE_TAO_SIDE,
                allowPartial: true,
                fullExit: true,
            })
        );
        expect(snapshot.allowPartial).toBe(false);
    });

    it('keeps the overshoot figure separate from the typed amount', () => {
        const snapshot = buildSwapSnapshot(baseInput({ amountRao: TAO, actualTotalRao: TAO + 5n }));
        expect(snapshot.amountRao).toBe(TAO);
        expect(snapshot.actualTotalRao).toBe(TAO + 5n);
    });
});

describe('isSnapshotStale', () => {
    const input = baseInput();
    const snapshot = buildSwapSnapshot(input);
    const current = comparisonFrom(input);

    it('is fresh against an unchanged form', () => {
        expect(isSnapshotStale(snapshot, current)).toBe(false);
    });

    it('stays fresh when only the price impact moved: a spot refresh is not a new trade', () => {
        const impact = { percent: 2, label: '2.00%', severity: 'warning' as const };
        const moved = comparisonFrom(baseInput({ sourceImpact: impact, destImpact: impact }));
        expect(isSnapshotStale(snapshot, moved)).toBe(false);
    });

    it('records the impact and the limit unit it was frozen with', () => {
        const impact = { percent: 0.2, label: '0.20%', severity: 'success' as const };
        const frozen = buildSwapSnapshot(
            baseInput({ sourceImpact: impact, limitPriceUnit: 'τ/α' })
        );
        expect(frozen.sourceImpact).toEqual(impact);
        expect(frozen.destImpact).toBeNull();
        expect(frozen.limitPriceUnit).toBe('τ/α');
    });

    it('is never stale against its own comparison, even where the builder normalises', () => {
        // A Root destination forces MEV off and the sentinel limit price; holding raw
        // form state against that would read as permanently stale and loop the refreeze.
        const rootInput = baseInput({
            route: buildSwapRoute({ source: FREE_TAO_SIDE, dest: netuidSide(ROOT_NETUID) })!,
            dest: netuidSide(ROOT_NETUID),
            mevMode: 'external',
            allowPartial: true,
        });
        const rootSnapshot = buildSwapSnapshot(rootInput);
        expect(rootSnapshot.mevMode).toBe('off');
        expect(isSnapshotStale(rootSnapshot, snapshotComparison(rootSnapshot))).toBe(false);
        expect(
            isSnapshotStale(rootSnapshot, snapshotComparison(buildSwapSnapshot(rootInput)))
        ).toBe(false);
    });

    it.each([
        ['the source side', { source: netuidSide(9) }],
        ['the destination side', { dest: netuidSide(9) }],
        ['the amount', { amountRao: 2n * TAO }],
        ['slippage', { slippagePercent: 1 }],
        // Same amount, same output, only the floor moved: a typed limit price, or one
        // re-derived from a new spot. The old guard must not be the one that gets signed.
        ['the limit price', { limitPriceRao: '404000000' }],
        ['allow partial', { allowPartial: false }],
        ['MEV', { mevMode: 'off' }],
        // A purchase looks identical from another account: same amount, same pool, same
        // quote. Nothing else here would notice whose money it now is.
        ['the account', { address: 'account-b' }],
        ['the source validator', { hotkey: 'other' }],
        ['the destination validator', { destHotkey: 'other' }],
        ['the quote itself', { quoteKey: 'key-2' }],
        // The holding moved under the review: same typed amount, different sale.
        ['what will actually be sold', { actualTotalRao: 3n * TAO }],
        ['becoming a full exit', { fullExit: true }],
        ['the positions it draws from', { batchEntries: [{ hotkey: 'other', amountRao: TAO }] }],
    ] as const)('goes stale when %s changes', (_label, overrides) => {
        expect(isSnapshotStale(snapshot, { ...current, ...overrides })).toBe(true);
    });
});

describe('planSwapCalls', () => {
    const route = buildSwapRoute({ source: netuidSide(5), dest: netuidSide(9) })!;

    it('emits nothing when the account holds no position to draw from', () => {
        // A validator is a property of the position; with no position there is no
        // address to put in the call, and building one throws inside the address decoder.
        const snapshot = buildSwapSnapshot(
            baseInput({
                route,
                source: netuidSide(5),
                dest: netuidSide(9),
                hotkey: '',
                batchEntries: [],
            })
        );
        expect(planSwapCalls(snapshot, route)).toEqual([]);
    });

    it('emits nothing for a stake with no destination validator resolved', () => {
        const stakeRoute = buildSwapRoute({ source: FREE_TAO_SIDE, dest: netuidSide(5) })!;
        const snapshot = buildSwapSnapshot(
            baseInput({ route: stakeRoute, hotkey: '', destHotkey: '', batchEntries: [] })
        );
        expect(planSwapCalls(snapshot, stakeRoute)).toEqual([]);
    });

    it('falls back to the single named validator when there are no batch entries', () => {
        const snapshot = buildSwapSnapshot(
            baseInput({
                route,
                source: netuidSide(5),
                dest: netuidSide(9),
                hotkey: 'A',
                batchEntries: [],
            })
        );
        const calls = planSwapCalls(snapshot, route);
        expect(calls).toHaveLength(1);
        expect(calls[0].call).toBe('swapStakeLimit');
    });

    it('routes a full exit through the full-limit call, from the snapshot alone', () => {
        const sellRoute = buildSwapRoute({ source: netuidSide(5), dest: FREE_TAO_SIDE })!;
        const snapshot = buildSwapSnapshot(
            baseInput({
                route: sellRoute,
                source: netuidSide(5),
                dest: FREE_TAO_SIDE,
                hotkey: 'A',
                fullExit: true,
                batchEntries: [{ hotkey: 'A', amountRao: TAO }],
            })
        );
        expect(planSwapCalls(snapshot, sellRoute)[0].call).toBe('removeStakeFullLimit');
    });

    it('emits nothing for a subnet swapped into itself', () => {
        // Same netuid on both sides is a validator move, and only means something once a
        // different destination validator is named. Without the guard this falls through to
        // `swapStakeLimit` with origin === destination: a well-formed extrinsic the chain
        // rejects after taking the fee.
        const selfRoute = buildSwapRoute({ source: netuidSide(5), dest: netuidSide(5) })!;
        const snapshot = buildSwapSnapshot(
            baseInput({
                route: selfRoute,
                source: netuidSide(5),
                dest: netuidSide(5),
                hotkey: 'A',
                batchEntries: [{ hotkey: 'A', amountRao: TAO }],
            })
        );
        expect(planSwapCalls(snapshot, selfRoute)).toEqual([]);
    });

    it('still moves stake between validators inside one subnet', () => {
        const moveRoute = buildSwapRoute({
            source: netuidSide(5),
            dest: netuidSide(5),
            hotkey: 'A',
            destHotkey: 'B',
        })!;
        const snapshot = buildSwapSnapshot(
            baseInput({
                route: moveRoute,
                source: netuidSide(5),
                dest: netuidSide(5),
                hotkey: 'A',
                destHotkey: 'B',
                batchEntries: [{ hotkey: 'A', amountRao: TAO }],
            })
        );
        const calls = planSwapCalls(snapshot, moveRoute);
        expect(calls).toHaveLength(1);
        expect(calls[0].call).toBe('moveStake');
    });

    it('splits a cross-subnet move per entry: in place on the destination validator, guarded moves elsewhere', () => {
        const moveRoute = buildSwapRoute({
            source: netuidSide(5),
            dest: netuidSide(9),
            hotkey: '',
            destHotkey: 'B',
            allPositions: true,
            moveStakeLimitAvailable: true,
        })!;
        const snapshot = buildSwapSnapshot(
            baseInput({
                route: moveRoute,
                source: netuidSide(5),
                dest: netuidSide(9),
                hotkey: '',
                destHotkey: 'B',
                limitPriceRao: '123',
                batchEntries: [
                    { hotkey: 'B', amountRao: TAO },
                    { hotkey: 'A', amountRao: TAO },
                ],
            })
        );
        const calls = planSwapCalls(snapshot, moveRoute);
        // The entry already on B has no hotkey to move; it swaps in place, guarded.
        expect(calls[0]).toEqual(
            expect.objectContaining({ call: 'swapStakeLimit', hotkey: 'B', limitPriceRao: '123' })
        );
        // The entry on A moves — and the runtime's guarded call carries the same limit.
        expect(calls[1]).toEqual(
            expect.objectContaining({
                call: 'moveStakeLimit',
                originHotkey: 'A',
                destinationHotkey: 'B',
                limitPriceRao: '123',
            })
        );
    });

    it('falls back to the bare move only where the runtime has no guarded call', () => {
        const legacyRoute = buildSwapRoute({
            source: netuidSide(5),
            dest: netuidSide(9),
            hotkey: 'A',
            destHotkey: 'B',
        })!;
        const snapshot = buildSwapSnapshot(
            baseInput({
                route: legacyRoute,
                source: netuidSide(5),
                dest: netuidSide(9),
                hotkey: 'A',
                destHotkey: 'B',
                batchEntries: [
                    { hotkey: 'B', amountRao: TAO },
                    { hotkey: 'A', amountRao: TAO },
                ],
            })
        );
        const calls = planSwapCalls(snapshot, legacyRoute);
        // Even the legacy world keeps the guard where no hotkey moves at all.
        expect(calls[0].call).toBe('swapStakeLimit');
        expect(calls[1].call).toBe('moveStake');
    });

    it('emits one call per batch entry', () => {
        const snapshot = buildSwapSnapshot(
            baseInput({
                route,
                source: netuidSide(5),
                dest: netuidSide(9),
                hotkey: 'A',
                batchEntries: [
                    { hotkey: 'A', amountRao: TAO },
                    { hotkey: 'B', amountRao: TAO },
                ],
            })
        );
        expect(planSwapCalls(snapshot, route)).toHaveLength(2);
    });
});

describe('canFreezeSnapshot', () => {
    const ok = {
        quoteCurrent: true,
        quoteFailed: false,
        quoteLoading: false,
        feeRao: TAO / 1000n,
        feeCurrent: true,
        amountRao: TAO,
    };

    it('allows freezing a current, priced quote', () => {
        expect(canFreezeSnapshot(ok)).toBe(true);
    });

    it.each([
        ['a stale quote', { quoteCurrent: false }],
        ['a failed quote', { quoteFailed: true }],
        ['a quote still loading', { quoteLoading: true }],
        ['an unknown fee', { feeRao: null }],
        // The fee still on hand the render after the trade changed shape is the last
        // shape's: frozen under the new trade, the review would show someone else's figure.
        ["the last trade shape's fee", { feeCurrent: false }],
        ['no amount', { amountRao: 0n }],
    ] as const)('refuses to freeze on %s', (_label, overrides) => {
        expect(canFreezeSnapshot({ ...ok, ...overrides })).toBe(false);
    });
});

describe('who carries the trade, frozen with it', () => {
    const RELAY = { url: 'https://relay', feeRao: 210_000n, feeAddress: 'relay-fees' };
    const MINE = { walletId: 'w1', address: 'relay-account' };
    const parts = [{ kind: 'network', amountRao: 1_480_000n, payer: 'trader' }] as const;

    it('keeps only the courier the mode uses', () => {
        const external = buildSwapSnapshot(
            baseInput({ mevMode: 'external', relay: RELAY, personalRelay: MINE })
        );
        expect(external.relay).toEqual(RELAY);
        expect(external.personalRelay).toBeNull();

        const personal = buildSwapSnapshot(
            baseInput({
                mevMode: 'personal',
                relay: RELAY,
                personalRelay: { ...MINE, label: 'Savings' } as typeof MINE,
            })
        );
        expect(personal.relay).toBeNull();
        // By wallet id — the signer needs it — and nothing more.
        expect(personal.personalRelay).toEqual(MINE);

        const direct = buildSwapSnapshot(baseInput({ mevMode: 'direct', relay: RELAY }));
        expect(direct.relay).toBeNull();
        expect(direct.personalRelay).toBeNull();
    });

    it('goes stale when the relay is swapped or repriced', () => {
        const input = baseInput({ relay: RELAY, feeKey: 'shape', feeComponents: parts });
        const snapshot = buildSwapSnapshot(input);
        expect(isSnapshotStale(snapshot, comparisonFrom(input))).toBe(false);
        expect(
            isSnapshotStale(snapshot, comparisonFrom({ ...input, relay: { ...RELAY, feeRao: 1n } }))
        ).toBe(true);
        expect(
            isSnapshotStale(
                snapshot,
                comparisonFrom({ ...input, relay: { ...RELAY, url: 'https://other' } })
            )
        ).toBe(true);
    });

    it('goes stale when the relay account changes', () => {
        const input = baseInput({ mevMode: 'personal', personalRelay: MINE });
        const snapshot = buildSwapSnapshot(input);
        expect(
            isSnapshotStale(
                snapshot,
                comparisonFrom({ ...input, personalRelay: { walletId: 'w2', address: 'other' } })
            )
        ).toBe(true);
    });

    it('goes stale when the fee moves, part or payer, or was priced for another shape', () => {
        const input = baseInput({ feeKey: 'shape', feeComponents: parts });
        const snapshot = buildSwapSnapshot(input);
        expect(
            isSnapshotStale(
                snapshot,
                comparisonFrom({
                    ...input,
                    feeComponents: [{ ...parts[0], amountRao: 1n }],
                })
            )
        ).toBe(true);
        expect(
            isSnapshotStale(
                snapshot,
                comparisonFrom({
                    ...input,
                    feeComponents: [{ ...parts[0], payer: 'relay_account' }],
                })
            )
        ).toBe(true);
        expect(isSnapshotStale(snapshot, comparisonFrom({ ...input, feeKey: 'other-shape' }))).toBe(
            true
        );
    });

    it('signs only with the courier the review was taken with', () => {
        const external = buildSwapSnapshot(baseInput({ mevMode: 'external', relay: RELAY }));
        expect(relayTermsMatch(external, { relay: { ...RELAY }, personalRelay: null })).toBe(true);
        expect(
            relayTermsMatch(external, { relay: { ...RELAY, feeRao: 1n }, personalRelay: null })
        ).toBe(false);
        expect(relayTermsMatch(external, { relay: null, personalRelay: null })).toBe(false);

        const personal = buildSwapSnapshot(baseInput({ mevMode: 'personal', personalRelay: MINE }));
        expect(relayTermsMatch(personal, { relay: RELAY, personalRelay: { ...MINE } })).toBe(true);
        expect(relayTermsMatch(personal, { relay: RELAY, personalRelay: null })).toBe(false);

        // A trade no relay carries has nothing to hold against the settings.
        const direct = buildSwapSnapshot(baseInput({ mevMode: 'direct' }));
        expect(relayTermsMatch(direct, { relay: null, personalRelay: null })).toBe(true);
    });

    it('through a route, holds only the personal relay the route uses', () => {
        // Reviewed with the external relay on, the route carries it in the leaf's own envelope:
        // a change of the external relay stops nothing.
        const external = buildSwapSnapshot(baseInput({ mevMode: 'external', relay: RELAY }));
        expect(routedRelayTermsMatch(external, { kind: 'direct' }, { personalRelay: null })).toBe(
            true
        );
        expect(routedRelayTermsMatch(external, null, { personalRelay: null })).toBe(true);
        // Carried by the personal relay: that relay is held, as off the route.
        const personal = buildSwapSnapshot(baseInput({ mevMode: 'personal', personalRelay: MINE }));
        expect(
            routedRelayTermsMatch(personal, { kind: 'personal' }, { personalRelay: { ...MINE } })
        ).toBe(true);
        expect(routedRelayTermsMatch(personal, { kind: 'personal' }, { personalRelay: null })).toBe(
            false
        );
        // The leaf's own envelope while a personal relay was reviewed: that relay carries nothing.
        expect(routedRelayTermsMatch(personal, { kind: 'direct' }, { personalRelay: null })).toBe(
            true
        );
    });
});

describe('partial fills', () => {
    // One rule, two readers: the snapshot that is signed and the form that describes the
    // trade before there is one. They cannot be allowed to answer differently.
    it('is off for a full exit, whatever the preference says', () => {
        expect(
            allowsPartialFill({ supportsAllowPartial: true, fullExit: true, chosen: true })
        ).toBe(false);
        const snapshot = buildSwapSnapshot(
            baseInput({
                route: buildSwapRoute({
                    source: netuidSide(5),
                    dest: FREE_TAO_SIDE,
                    hotkey: 'validator-a',
                })!,
                source: netuidSide(5),
                dest: FREE_TAO_SIDE,
                allowPartial: true,
                fullExit: true,
            })
        );
        expect(snapshot?.allowPartial).toBe(false);
        expect(planSwapCalls(snapshot!, snapshot!.route)[0]).toEqual(
            expect.objectContaining({ call: 'removeStakeFullLimit' })
        );
    });

    it('is on for an ordinary sale the route can fill in part', () => {
        expect(
            allowsPartialFill({ supportsAllowPartial: true, fullExit: false, chosen: true })
        ).toBe(true);
        const snapshot = buildSwapSnapshot(
            baseInput({
                route: buildSwapRoute({
                    source: netuidSide(5),
                    dest: FREE_TAO_SIDE,
                    hotkey: 'validator-a',
                })!,
                source: netuidSide(5),
                dest: FREE_TAO_SIDE,
                allowPartial: true,
            })
        );
        expect(snapshot?.allowPartial).toBe(true);
    });
});

describe('locked entry decisions are frozen', () => {
    it('consumes per-entry flags, including a capped entry under a global full-exit intent', () => {
        const source = netuidSide(5),
            dest = FREE_TAO_SIDE;
        const snapshot = buildSwapSnapshot(
            baseInput({
                source,
                dest,
                route: buildSwapRoute({ source, dest })!,
                fullExit: true,
                batchEntries: [
                    { hotkey: 'a', amountRao: 7n, fullExit: true },
                    { hotkey: 'b', amountRao: 3n, fullExit: false },
                ],
            })
        );
        expect(planSwapCalls(snapshot, snapshot.route).map(p => p.call)).toEqual([
            'removeStakeFullLimit',
            'removeStakeLimit',
        ]);
        const changed = {
            ...snapshot,
            batchEntries: snapshot.batchEntries.map(p => ({ ...p, fullExit: false })),
        };
        expect(isSnapshotStale(snapshot, snapshotComparison(changed))).toBe(true);
    });
    it('compares selected gross positions even when capped entries and totals do not move', () => {
        const snapshot = buildSwapSnapshot(
            baseInput({
                lockPlan: {
                    minStakeRao: 1n,
                    minEntryRao: 2n,
                    positions: [{ netuid: 5, hotkey: 'a', alphaRao: 8n, taoValueRao: 8n }],
                },
            })
        );
        const current = snapshotComparison({
            ...snapshot,
            lockPlan: {
                ...snapshot.lockPlan!,
                positions: [{ netuid: 5, hotkey: 'a', alphaRao: 9n, taoValueRao: 9n }],
            },
        });
        expect(isSnapshotStale(snapshot, current)).toBe(true);
    });
    it('is stale when only the sweep facts the plan was kept clear by moved', () => {
        const snapshot = buildSwapSnapshot(
            baseInput({
                lockPlan: {
                    minStakeRao: 1n,
                    positions: [{ netuid: 5, hotkey: 'a', alphaRao: 8n, taoValueRao: 8n }],
                    sweep: { minStakeRao: 2n, priceFloorRao: 10n },
                },
            })
        );
        const withSweep = (sweep: { minStakeRao: bigint | null; priceFloorRao: bigint | null }) =>
            snapshotComparison({ ...snapshot, lockPlan: { ...snapshot.lockPlan!, sweep } });
        expect(isSnapshotStale(snapshot, withSweep({ minStakeRao: 2n, priceFloorRao: 10n }))).toBe(
            false
        );
        expect(isSnapshotStale(snapshot, withSweep({ minStakeRao: 2n, priceFloorRao: 11n }))).toBe(
            true
        );
        expect(isSnapshotStale(snapshot, withSweep({ minStakeRao: 3n, priceFloorRao: 10n }))).toBe(
            true
        );
    });
    it('never falls back to an uncapped single call after the floor dropped every entry', () => {
        const source = netuidSide(5),
            dest = FREE_TAO_SIDE;
        const snapshot = buildSwapSnapshot(
            baseInput({
                source,
                dest,
                route: buildSwapRoute({ source, dest })!,
                batchEntries: [],
                lockPlan: { positions: [], minStakeRao: 1n },
                actualTotalRao: 0n,
            })
        );
        expect(planSwapCalls(snapshot, snapshot.route)).toEqual([]);
    });
});

describe('the call a buy with no amount stands for', () => {
    const standIn = { hotkey: 'h', netuid: 5 };

    it('has the real call’s shape and the chosen partial fill', () => {
        for (const allowPartial of [false, true]) {
            expect(
                swapStandInCall({ ...standIn, chainCall: 'addStakeLimit', allowPartial })
            ).toEqual({
                call: 'addStakeLimit',
                hotkey: 'h',
                netuid: 5,
                amountRao: 0n,
                limitPriceRao: '1',
                allowPartial,
            });
        }
    });

    it('is a plain stake where the route has no price limit', () => {
        for (const chainCall of ['addStake', undefined] as const) {
            expect(swapStandInCall({ ...standIn, chainCall, allowPartial: true })).toEqual({
                call: 'addStake',
                hotkey: 'h',
                netuid: 5,
                amountRao: 0n,
            });
        }
    });
});
