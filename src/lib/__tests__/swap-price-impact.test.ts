import {
    calcPriceImpact,
    priceImpactRows,
    priceImpactSeverity,
    swapPriceRows,
    subnetSpotPrice,
} from '../swap/price-impact';

const TAO = 1_000_000_000n;

describe('calcPriceImpact', () => {
    it('is near zero when the pool returns exactly the spot rate', () => {
        // 100 TAO in at 0.5 TAO per alpha should return 200 alpha.
        const impact = calcPriceImpact({
            actualOutputRao: 200n * TAO,
            inputRao: 100n * TAO,
            spotPriceRao: 500_000_000n,
            isSelling: false,
        });
        expect(impact).not.toBeNull();
        expect(impact!.percent).toBeCloseTo(0);
        expect(impact!.label).toBe('<0.01%');
        expect(impact!.severity).toBe('success');
    });

    it('is positive when the pool returns less than spot suggested', () => {
        const impact = calcPriceImpact({
            actualOutputRao: 150n * TAO,
            inputRao: 100n * TAO,
            spotPriceRao: 500_000_000n,
            isSelling: false,
        });
        expect(impact!.percent).toBeCloseTo((200 / 150 - 1) * 100);
        expect(impact!.severity).toBe('danger');
    });

    it('applies spot the other way round when selling', () => {
        // 200 alpha out at 0.5 should return 100 TAO.
        const impact = calcPriceImpact({
            actualOutputRao: 100n * TAO,
            inputRao: 200n * TAO,
            spotPriceRao: 500_000_000n,
            isSelling: true,
        });
        expect(impact!.percent).toBeCloseTo(0);
    });

    it('reports unknown rather than zero when the price is missing', () => {
        expect(
            calcPriceImpact({
                actualOutputRao: 100n,
                inputRao: 100n,
                spotPriceRao: 0n,
                isSelling: false,
            })
        ).toBeNull();
        expect(
            calcPriceImpact({
                actualOutputRao: 100n,
                inputRao: 100n,
                spotPriceRao: -1n,
                isSelling: false,
            })
        ).toBeNull();
    });

    it('reports unknown when there is no trade to measure', () => {
        expect(
            calcPriceImpact({
                actualOutputRao: 0n,
                inputRao: 100n,
                spotPriceRao: 500_000_000n,
                isSelling: false,
            })
        ).toBeNull();
        expect(
            calcPriceImpact({
                actualOutputRao: 100n,
                inputRao: 0n,
                spotPriceRao: 500_000_000n,
                isSelling: false,
            })
        ).toBeNull();
    });

    it('accepts bigint amounts', () => {
        const impact = calcPriceImpact({
            actualOutputRao: 200_000_000_000n,
            inputRao: 100_000_000_000n,
            spotPriceRao: 500_000_000n,
            isSelling: false,
        });
        expect(impact!.percent).toBeCloseTo(0);
    });

    it('uses three decimals in the tenth-of-a-percent band', () => {
        const impact = calcPriceImpact({
            actualOutputRao: 200n * TAO,
            inputRao: 100_050_000_000n,
            spotPriceRao: 500_000_000n,
            isSelling: false,
        });
        expect(impact!.label).toMatch(/^0\.0\d{2}%$/);
    });
});

describe('priceImpactSeverity', () => {
    it("bands by magnitude, ignoring direction, on the extension's four steps", () => {
        expect(priceImpactSeverity(0.49)).toBe('success');
        expect(priceImpactSeverity(-0.49)).toBe('success');
        expect(priceImpactSeverity(0.5)).toBe('caution');
        expect(priceImpactSeverity(0.99)).toBe('caution');
        expect(priceImpactSeverity(1)).toBe('warning');
        // Five itself is still a warning there, danger only past it.
        expect(priceImpactSeverity(5)).toBe('warning');
        expect(priceImpactSeverity(5.01)).toBe('danger');
        expect(priceImpactSeverity(-20)).toBe('danger');
    });
});

describe('priceImpactRows', () => {
    const impact = (percent: number) => ({
        percent,
        label: `${percent}%`,
        severity: priceImpactSeverity(percent),
    });
    const both = { kind: 'legs', source: 5, dest: 9 } as const;

    it('names the pools as the extension does', () => {
        expect(
            priceImpactRows({ plan: both, source: impact(0.1), dest: impact(2), settled: true })
        ).toEqual([
            { key: 'source', label: 'Source price impact', value: '0.1%', severity: 'success' },
            { key: 'dest', label: 'Dest. price impact', value: '2%', severity: 'warning' },
        ]);
        const buy = { kind: 'legs', source: null, dest: 9 } as const;
        expect(
            priceImpactRows({ plan: buy, source: null, dest: impact(0.7), settled: true })
        ).toEqual([{ key: 'dest', label: 'Price impact', value: '0.7%', severity: 'caution' }]);
    });

    it('keeps the labels by route when a figure is missing', () => {
        const rows = priceImpactRows({ plan: both, source: null, dest: impact(1), settled: true });
        expect(rows.map(row => row.label)).toEqual(['Source price impact', 'Dest. price impact']);
    });

    it('says a missing figure is on its way, then that it is unknown', () => {
        const pending = priceImpactRows({ plan: both, source: null, dest: null, settled: false });
        expect(pending.map(row => row.value)).toEqual(['…', '…']);
        const unknown = priceImpactRows({ plan: both, source: null, dest: null, settled: true });
        expect(unknown.map(row => row.value)).toEqual(['—', '—']);
    });

    it('has nothing to say where no pool is crossed', () => {
        expect(
            priceImpactRows({ plan: { kind: 'identity' }, source: null, dest: null, settled: true })
        ).toEqual([]);
    });
});

describe('swapPriceRows', () => {
    const prices = { '5': 12_800_000n, '9': 54_200_000n };
    const sources = { '5': 'live', '9': 'live' } as const;
    const rowsFor = (
        plan: Parameters<typeof swapPriceRows>[0]['plan'],
        symbols: Partial<
            Pick<Parameters<typeof swapPriceRows>[0], 'sourceSymbol' | 'destSymbol'>
        > = {}
    ) =>
        swapPriceRows({
            plan,
            prices,
            sources,
            sourceName: 'Hone',
            destName: 'Targon',
            sourceSymbol: 'α',
            destSymbol: 'β',
            ...symbols,
        });

    it('quotes each traded token in τ, then, for two subnets, the rate between them', () => {
        // 0.0128 / 0.0542 — what one unit sold buys of the unit bought; the τ prices
        // above cannot answer that directly, so the rate line says it, each symbol
        // bidi-fenced like every unit the sheet prints.
        expect(rowsFor({ kind: 'legs', source: 5, dest: 9 })).toEqual([
            { key: 'source', label: 'Hone', value: '0.0128 ⁨τ⁩', live: true },
            { key: 'dest', label: 'Targon', value: '0.0542 ⁨τ⁩', live: true },
            { key: 'rate', label: 'Rate', value: '1 ⁨α⁩ = 0.236162 ⁨β⁩' },
        ]);
    });

    it('gives a τ pair no rate line — the subnet priced in τ already is the rate', () => {
        const rows = rowsFor({ kind: 'legs', source: null, dest: 9 }, { sourceSymbol: 'τ' });
        expect(rows.map(row => row.label)).toEqual(['Targon']);
    });

    it('contributes no row for a missing price — the rate goes with it, never a guess', () => {
        expect(rowsFor({ kind: 'legs', source: 5, dest: 42 }).map(row => row.key)).toEqual([
            'source',
        ]);
    });

    it('has nothing to price without a pool', () => {
        expect(rowsFor({ kind: 'identity' })).toEqual([]);
    });

    it('marks a price that is not the pool read now, so its row wears the warning', () => {
        const rows = swapPriceRows({
            plan: { kind: 'legs', source: 5, dest: 9 },
            prices,
            sources: { '5': 'backend', '9': 'previous' },
            sourceName: 'Hone',
            destName: 'Targon',
            sourceSymbol: 'α',
            destSymbol: 'β',
        });
        expect(rows.map(row => row.live)).toEqual([false, false, undefined]);
    });
});

describe('selected subnet spot price', () => {
    it('prices a subnet without a route, validator or amount, including Root', () => {
        const prices = { '0': TAO, '5': 12_800_000n, '9': 54_200_000n };
        const sources = { '0': 'live', '5': 'live', '9': 'previous' } as const;
        expect(subnetSpotPrice(0, prices, sources)).toEqual({ value: '1 ⁨τ⁩', live: true });
        expect(subnetSpotPrice(5, prices, sources)).toEqual({ value: '0.0128 ⁨τ⁩', live: true });
        expect(subnetSpotPrice(9, prices, sources)).toEqual({ value: '0.0542 ⁨τ⁩', live: false });
        expect(subnetSpotPrice(42, prices, sources)).toBeNull();
    });
    it('does not carry another subnet price through a selection or missing data', () => {
        expect(subnetSpotPrice(5, { '9': 54_200_000n }, { '9': 'live' })).toBeNull();
        expect(subnetSpotPrice(5, { '5': 0n }, { '5': 'live' })).toBeNull();
        expect(subnetSpotPrice(5, { '5': -1n }, { '5': 'live' })).toBeNull();
    });
    it('preserves tiny prices and flags backend fallback using the existing details format', () => {
        expect(subnetSpotPrice(5, { '5': 1n }, { '5': 'backend' })).toEqual({
            value: '1.00e-9 ⁨τ⁩',
            live: false,
        });
    });
});
