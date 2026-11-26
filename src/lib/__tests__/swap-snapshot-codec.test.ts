/**
 * The journal carries the frozen review as a string; these prove nothing is lost on the
 * way there and back, and that damaged storage degrades to "no snapshot", never a throw.
 */
import { decodeSwapSnapshot, encodeSwapSnapshot } from '@/src/lib/swap/snapshot';
import type { SwapSnapshot } from '@/src/lib/swap/types';

const SNAPSHOT: SwapSnapshot = {
    operation: 'swap',
    route: {
        operation: 'swap',
        selectedNetuid: 5,
        destinationNetuid: 9,
        unstakeAll: false,
        allPositions: false,
        usesMoveStake: false,
        protectedMoves: true,
    },
    source: { kind: 'netuid', netuid: 5 },
    dest: { kind: 'netuid', netuid: 9 },
    amountRao: 30_000_000n,
    actualTotalRao: 30_000_123n,
    outputRao: 1_120_000_000n,
    limitPriceRao: '6900000',
    limitPriceUnit: 'τ/α',
    slippagePercent: 0.3,
    sourceImpact: { percent: 0.02, label: '<0.01%', severity: 'success' },
    destImpact: null,
    priceRows: [{ key: 'dest', label: 'Targon', value: '0.0542 τ' }],
    sourcePriceRao: 321_000n,
    destPriceRao: 54_200_000n,
    allowPartial: false,
    mevMode: 'personal',
    address: '5Trader',
    hotkey: '5Hot',
    destHotkey: '5DestHot',
    batchEntries: [{ hotkey: '5Hot', amountRao: 30_000_000n }],
    fullExit: false,
    feeRao: 945_000n,
    feeComponents: [{ kind: 'network', amountRao: 945_000n, payer: 'trader' }],
    feeKey: 'key',
    relay: null,
    personalRelay: { walletId: 'w1', address: '5Relay' },
    quoteKey: 'quote',
    takenAt: 1_758_000_000_000,
};

describe('swap snapshot codec', () => {
    it('round-trips every field, bigints included', () => {
        expect(decodeSwapSnapshot(encodeSwapSnapshot(SNAPSHOT))).toEqual(SNAPSHOT);
    });

    it('keeps a tag-shaped token symbol a string: only bigint keys revive', () => {
        const crafted = {
            ...SNAPSHOT,
            limitPriceUnit: '\u00a7big\u00a71/\u03b1',
        };
        const decoded = decodeSwapSnapshot(encodeSwapSnapshot(crafted));
        expect(decoded?.limitPriceUnit).toBe('\u00a7big\u00a71/\u03b1');
        expect(typeof decoded?.amountRao).toBe('bigint');
    });

    it('answers null, never throws, for what is not a snapshot', () => {
        expect(decodeSwapSnapshot('not json')).toBeNull();
        expect(decodeSwapSnapshot('{}')).toBeNull();
        expect(decodeSwapSnapshot('null')).toBeNull();
        // A bigint field arriving as a plain number is an older shape, not a snapshot.
        const wrongShape = JSON.parse(encodeSwapSnapshot(SNAPSHOT)) as Record<string, unknown>;
        wrongShape.amountRao = 1;
        expect(decodeSwapSnapshot(JSON.stringify(wrongShape))).toBeNull();
    });
});

it('round-trips lock plan rao and per-entry call decisions', () => {
    const snapshot: SwapSnapshot = {
        ...SNAPSHOT,
        batchEntries: [
            { hotkey: 'a', amountRao: 7n, fullExit: true },
            { hotkey: 'b', amountRao: 3n, fullExit: false },
        ],
        lockPlan: {
            positions: [
                { netuid: 5, hotkey: 'a', alphaRao: 9_007_199_254_740_993n, taoValueRao: null },
            ],
            minStakeRao: 1n,
            minEntryRao: 3n,
            onlyHotkey: 'a',
            excludeHotkey: 'c',
            sweep: { minStakeRao: 2_000_000n, priceFloorRao: 9_007_199_254_740_995n },
        },
    };
    const decoded = decodeSwapSnapshot(encodeSwapSnapshot(snapshot));
    expect(decoded).toEqual(snapshot);
    // The sweep guard is arithmetic on these after a resume: they come back as rao.
    expect(typeof decoded?.lockPlan?.sweep?.priceFloorRao).toBe('bigint');
    expect(typeof decoded?.lockPlan?.sweep?.minStakeRao).toBe('bigint');
});
