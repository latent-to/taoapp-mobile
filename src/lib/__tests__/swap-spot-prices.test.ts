import { resolveSpotPrices, resolveSubnetSpotPrices } from '../swap/spot-prices';
import { priceRaoOfNumber } from '../swap/rational';

describe('resolveSpotPrices', () => {
    const display = { '0': 1, '1': 0.0078, '4': 0.058, '51': 0.081 };

    it('uses the backend price, in rao, until the chain price arrives', () => {
        // A form opened before the chain fetch resolves must still quote, not sit dead.
        const spot = resolveSpotPrices(display, null, false);
        expect(spot.rao).toEqual({
            '0': 1_000_000_000n,
            '1': 7_800_000n,
            '4': 58_000_000n,
            '51': 81_000_000n,
        });
        expect(spot.source['1']).toBe('backend');
        expect(spot.source['51']).toBe('backend');
    });

    it('holds Root at one for one, live, whatever the other sources say', () => {
        // Root has no pool: its price is a definition, never a stale or borrowed figure.
        for (const spot of [
            resolveSpotPrices(display, null, false),
            resolveSpotPrices({ ...display, '0': 0.97 }, { '0': 5n }, false),
        ]) {
            expect(spot.rao['0']).toBe(1_000_000_000n);
            expect(spot.source['0']).toBe('live');
        }
    });

    it("lets the chain's rao win wherever it exists, tagged by how fresh it is", () => {
        // The backend screener said 0.081; the pool's own marginal is 0.08143144.
        const live = resolveSpotPrices(display, { '51': 81_431_440n }, true);
        expect(live.rao['51']).toBe(81_431_440n);
        expect(live.source['51']).toBe('live');
        // Untouched netuids keep the backend price.
        expect(live.rao['1']).toBe(7_800_000n);
        expect(live.source['1']).toBe('backend');
        // Read before this visit: still the chain's number, not a live one.
        expect(resolveSpotPrices(display, { '51': 81_431_440n }, false).source['51']).toBe(
            'previous'
        );
    });

    it('never overrides a real price with a missing or nonsensical one', () => {
        const spot = resolveSpotPrices(display, { '1': 0n, '51': -1n }, true);
        expect(spot.rao['1']).toBe(7_800_000n);
        expect(spot.rao['51']).toBe(81_000_000n);
        expect(spot.source['1']).toBe('backend');
    });

    it('does not mutate its inputs', () => {
        const chain = { '1': 7_900_000n };
        resolveSpotPrices(display, chain, true);
        expect(display['1']).toBe(0.0078);
        expect(chain['1']).toBe(7_900_000n);
    });
});

describe('a backend price becomes rao without drift', () => {
    it('recovers the rao a price was quoted in, to the rao', () => {
        // A price the backend sends is a rao figure printed as TAO; read back, it is that rao.
        let seed = 17n;
        const next = (bound: bigint) => {
            seed = (seed * 6364136223846793005n + 1442695040888963407n) % 2n ** 64n;
            return seed % bound;
        };
        for (let i = 0; i < 20_000; i++) {
            const rao = next(10n ** 15n) + 1n; // up to a million TAO per alpha
            const printed = Number(rao) / 1e9;
            expect(priceRaoOfNumber(printed)).toBe(rao);
        }
    });

    it('rounds a price finer than a rao to the nearest rao, and refuses no price', () => {
        expect(priceRaoOfNumber(0.0000000004)).toBeNull(); // rounds to 0 rao: no price
        expect(priceRaoOfNumber(0.0000000016)).toBe(2n);
        expect(priceRaoOfNumber(0)).toBeNull();
        expect(priceRaoOfNumber(Number.NaN)).toBeNull();
    });
});

describe('resolveSubnetSpotPrices', () => {
    it('prices a page’s subnet list exactly as the swap form prices its own', () => {
        const subnets = [
            { netuid: 0, price: 1 },
            { netuid: 4, price: 0.058 },
            { netuid: 51, price: 0.081 },
        ];
        const chain = { '51': 81_431_440n };
        expect(resolveSubnetSpotPrices(subnets, chain, true)).toEqual(
            resolveSpotPrices({ '0': 1, '4': 0.058, '51': 0.081 }, chain, true)
        );
    });
});
