import {
    FREE_TAO_LABEL,
    FREE_TAO_SIDE,
    applySideSelection,
    defaultSides,
    deriveOperation,
    flipSides,
    largestPositionNetuid,
    netuidSide,
    reconcileSidesAfterPositions,
    sidesEqual,
    smartFlipSides,
} from '../swap/sides';
import { ROOT_NETUID } from '../swap/types';

const position = (netuid: number, stake: number) => ({ netuid, stake });

describe('deriveOperation', () => {
    it('reads free TAO into a subnet as a stake', () => {
        expect(deriveOperation(FREE_TAO_SIDE, netuidSide(5))).toBe('stake');
    });

    it('reads a subnet back into free TAO as an unstake', () => {
        expect(deriveOperation(netuidSide(5), FREE_TAO_SIDE)).toBe('unstake');
    });

    it('reads one subnet into another as a swap', () => {
        expect(deriveOperation(netuidSide(5), netuidSide(9))).toBe('swap');
    });

    it('treats stake on Root as an ordinary subnet side, not as free TAO', () => {
        expect(deriveOperation(FREE_TAO_SIDE, netuidSide(ROOT_NETUID))).toBe('stake');
        expect(deriveOperation(netuidSide(ROOT_NETUID), FREE_TAO_SIDE)).toBe('unstake');
    });

    it('rejects free TAO on both sides', () => {
        expect(deriveOperation(FREE_TAO_SIDE, FREE_TAO_SIDE)).toBeNull();
    });

    it('allows the same subnet on both sides — that is a validator move', () => {
        expect(deriveOperation(netuidSide(5), netuidSide(5))).toBe('swap');
    });
});

describe('applySideSelection', () => {
    it('returns the same object when the side does not change', () => {
        const sides = { source: FREE_TAO_SIDE, dest: netuidSide(5) };
        expect(applySideSelection(sides, 'source', FREE_TAO_SIDE)).toBe(sides);
    });

    it('displaces the other side when free TAO would land on both', () => {
        const sides = { source: netuidSide(5), dest: FREE_TAO_SIDE };
        const next = applySideSelection(sides, 'source', FREE_TAO_SIDE);
        expect(next.source).toEqual(FREE_TAO_SIDE);
        expect(next.dest).toEqual(netuidSide(5));
    });

    it('displaces in the other direction too', () => {
        const sides = { source: FREE_TAO_SIDE, dest: netuidSide(7) };
        const next = applySideSelection(sides, 'dest', FREE_TAO_SIDE);
        expect(next.dest).toEqual(FREE_TAO_SIDE);
        expect(next.source).toEqual(netuidSide(7));
    });

    it('leaves the same subnet on both sides alone', () => {
        const sides = { source: netuidSide(5), dest: netuidSide(9) };
        const next = applySideSelection(sides, 'dest', netuidSide(5));
        expect(next.source).toEqual(netuidSide(5));
        expect(next.dest).toEqual(netuidSide(5));
    });
});

describe('smartFlipSides', () => {
    it('reverses plainly when the account can fund the reversed From', () => {
        const next = smartFlipSides({
            source: FREE_TAO_SIDE,
            dest: netuidSide(5),
            positions: [position(5, 10)],
            hasFreeTao: true,
        });
        expect(next).toEqual({ source: netuidSide(5), dest: FREE_TAO_SIDE });
    });

    it('falls back to the largest position when the reversed From has no stake', () => {
        const next = smartFlipSides({
            source: FREE_TAO_SIDE,
            dest: netuidSide(5),
            positions: [position(3, 2), position(8, 40)],
            hasFreeTao: true,
        });
        expect(next.source).toEqual(netuidSide(8));
    });

    it('falls back to free TAO when there are no positions at all', () => {
        const next = smartFlipSides({
            source: FREE_TAO_SIDE,
            dest: netuidSide(5),
            positions: [],
            hasFreeTao: true,
        });
        expect(next.source).toEqual(FREE_TAO_SIDE);
        expect(next.dest).toEqual(netuidSide(5));
    });

    it('is a no-op when nothing can fund any side', () => {
        const sides = { source: FREE_TAO_SIDE, dest: netuidSide(5) };
        expect(smartFlipSides({ ...sides, positions: [], hasFreeTao: false })).toEqual(sides);
    });

    it('ignores a position recorded with a zero balance', () => {
        const next = smartFlipSides({
            source: FREE_TAO_SIDE,
            dest: netuidSide(5),
            positions: [position(5, 0)],
            hasFreeTao: false,
        });
        expect(next).toEqual({ source: FREE_TAO_SIDE, dest: netuidSide(5) });
    });
});

describe('largestPositionNetuid', () => {
    it('aggregates the same subnet across validators before comparing', () => {
        expect(largestPositionNetuid([position(1, 6), position(2, 5), position(1, 4)])).toBe(1);
    });

    it('is null when there are no positions', () => {
        expect(largestPositionNetuid([])).toBeNull();
    });
});

describe('reconcileSidesAfterPositions', () => {
    const base = { source: netuidSide(5), dest: FREE_TAO_SIDE, hadPrefill: false };

    it('waits until positions have actually loaded', () => {
        expect(
            reconcileSidesAfterPositions({ ...base, positions: [], positionsLoaded: false })
        ).toBeNull();
    });

    it('drops a From the account has no stake in', () => {
        expect(
            reconcileSidesAfterPositions({ ...base, positions: [], positionsLoaded: true })
        ).toEqual(defaultSides());
    });

    it('keeps a prefilled From even when positions look empty', () => {
        expect(
            reconcileSidesAfterPositions({
                ...base,
                hadPrefill: true,
                positions: [],
                positionsLoaded: true,
            })
        ).toBeNull();
    });

    it('keeps a From the account does hold', () => {
        expect(
            reconcileSidesAfterPositions({
                ...base,
                positions: [position(5, 3)],
                positionsLoaded: true,
            })
        ).toBeNull();
    });

    it('leaves a free TAO From alone', () => {
        expect(
            reconcileSidesAfterPositions({
                source: FREE_TAO_SIDE,
                dest: netuidSide(5),
                hadPrefill: false,
                positions: [],
                positionsLoaded: true,
            })
        ).toBeNull();
    });
});

describe('sidesEqual and flipSides', () => {
    it('compares kind and netuid', () => {
        expect(sidesEqual(netuidSide(1), netuidSide(1))).toBe(true);
        expect(sidesEqual(netuidSide(1), netuidSide(2))).toBe(false);
        expect(sidesEqual(FREE_TAO_SIDE, netuidSide(0))).toBe(false);
    });

    it('flips without interpreting anything', () => {
        expect(flipSides(FREE_TAO_SIDE, netuidSide(4))).toEqual({
            source: netuidSide(4),
            dest: FREE_TAO_SIDE,
        });
    });
});

describe('Available TAO in the token pickers', () => {
    it('is named the same wherever it is listed', () => {
        // Both pickers read this one label, so they cannot name or offer free TAO
        // differently.
        expect(FREE_TAO_LABEL).toBe('Available TAO');
    });

    it('can be chosen on either side', () => {
        // Picking it as the From is a buy; picking it as the To is a sell. Both are real
        // operations, so neither picker has any business hiding it.
        expect(deriveOperation(FREE_TAO_SIDE, netuidSide(5))).toBe('stake');
        expect(deriveOperation(netuidSide(5), FREE_TAO_SIDE)).toBe('unstake');
    });

    it('flips the form rather than putting itself on both sides', () => {
        // From is free TAO already, and the To picker offers it too: the sides swap instead
        // of collapsing into a pair that resolves to no operation.
        const sides = { source: FREE_TAO_SIDE, dest: netuidSide(5) };
        expect(applySideSelection(sides, 'dest', FREE_TAO_SIDE)).toEqual({
            source: netuidSide(5),
            dest: FREE_TAO_SIDE,
        });
    });
});
