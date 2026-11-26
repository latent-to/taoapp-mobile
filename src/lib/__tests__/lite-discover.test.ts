import {
    buildOnChainDiscoverRows,
    getOnChainDiscoverEmptyMessage,
    selectOnChainDiscoverRows,
} from '@/src/lib/lite-discover';

const rows = buildOnChainDiscoverRows([
    {
        netuid: 0,
        subnetName: 'Root',
        tokenSymbol: 'TAO',
        price: 1,
        alphaLiquidity: 0,
        isActiveDiscover: false,
    },
    {
        netuid: 2,
        subnetName: 'Beta',
        tokenSymbol: 'BETA',
        price: 0.25,
        alphaLiquidity: 10,
    },
    {
        netuid: 1,
        subnetName: 'Alpha',
        tokenSymbol: 'ALPHA',
        price: 0.5,
        alphaLiquidity: 20,
    },
    {
        netuid: 3,
        subnetName: '',
        tokenSymbol: '',
        price: Number.NaN,
        alphaLiquidity: Number.POSITIVE_INFINITY,
    },
]);

describe('on-chain Lite Discover model', () => {
    it('maps only proven current-chain fields and keeps unavailable values nullable', () => {
        expect(rows).toEqual([
            {
                netuid: 2,
                subnetName: 'Beta',
                tokenSymbol: 'BETA',
                priceTao: 0.25,
                alphaLiquidityAlpha: 10,
            },
            {
                netuid: 1,
                subnetName: 'Alpha',
                tokenSymbol: 'ALPHA',
                priceTao: 0.5,
                alphaLiquidityAlpha: 20,
            },
            {
                netuid: 3,
                subnetName: 'Subnet 3',
                tokenSymbol: 'SN3',
                priceTao: null,
                alphaLiquidityAlpha: null,
            },
        ]);
        expect(rows[0]).not.toHaveProperty('priceChange24h');
        expect(rows[0]).not.toHaveProperty('marketCap');
        expect(rows[0]).not.toHaveProperty('usd');
    });

    it('searches names, symbols, and netuids and filters the watchlist', () => {
        const input = {
            rows,
            watchlist: [2],
            watchlistOnly: false,
            sort: 'subnet' as const,
            direction: 'ascending' as const,
        };

        expect(
            selectOnChainDiscoverRows({ ...input, query: 'beta' }).map(row => row.netuid)
        ).toEqual([2]);
        expect(
            selectOnChainDiscoverRows({ ...input, query: 'ALPHA' }).map(row => row.netuid)
        ).toEqual([1]);
        expect(selectOnChainDiscoverRows({ ...input, query: '3' }).map(row => row.netuid)).toEqual([
            3,
        ]);
        expect(
            selectOnChainDiscoverRows({ ...input, query: '', watchlistOnly: true }).map(
                row => row.netuid
            )
        ).toEqual([2]);
    });

    it('sorts by subnet or current TAO price without promoting missing prices', () => {
        const input = {
            rows,
            query: '',
            watchlist: [],
            watchlistOnly: false,
        };

        expect(
            selectOnChainDiscoverRows({
                ...input,
                sort: 'subnet',
                direction: 'ascending',
            }).map(row => row.netuid)
        ).toEqual([1, 2, 3]);
        expect(
            selectOnChainDiscoverRows({
                ...input,
                sort: 'subnet',
                direction: 'descending',
            }).map(row => row.netuid)
        ).toEqual([3, 2, 1]);
        expect(
            selectOnChainDiscoverRows({
                ...input,
                sort: 'price',
                direction: 'descending',
            }).map(row => row.netuid)
        ).toEqual([1, 2, 3]);
    });

    it('orders the subnet column by netuid even when names disagree', () => {
        const disagreeing = buildOnChainDiscoverRows([
            { netuid: 2, subnetName: 'Alpha', tokenSymbol: 'ALPHA', price: 0.5, alphaLiquidity: 1 },
            { netuid: 1, subnetName: 'Zulu', tokenSymbol: 'ZULU', price: 0.25, alphaLiquidity: 1 },
        ]);
        expect(
            selectOnChainDiscoverRows({
                rows: disagreeing,
                query: '',
                watchlist: [],
                watchlistOnly: false,
                sort: 'subnet',
                direction: 'ascending',
            }).map(row => row.netuid)
        ).toEqual([1, 2]);
    });

    it('excludes root and dynamic subnets proven inactive', () => {
        expect(
            buildOnChainDiscoverRows([
                {
                    netuid: 0,
                    subnetName: 'Root',
                    tokenSymbol: 'TAO',
                    price: 1,
                    alphaLiquidity: 0,
                },
                {
                    netuid: 4,
                    subnetName: 'Inactive',
                    tokenSymbol: 'OFF',
                    price: 0.1,
                    alphaLiquidity: 0,
                    isActiveDiscover: false,
                },
                {
                    netuid: 5,
                    subnetName: 'Active',
                    tokenSymbol: 'ON',
                    price: 0.2,
                    alphaLiquidity: 2,
                    isActiveDiscover: true,
                },
            ]).map(row => row.netuid)
        ).toEqual([5]);
    });

    it('distinguishes an on-chain load failure from a true empty result', () => {
        expect(
            getOnChainDiscoverEmptyMessage({
                isLoading: false,
                error: 'price read failed',
                hasOnChainRows: false,
            })
        ).toBe('Unable to load on-chain subnets. Please try again.');
        expect(
            getOnChainDiscoverEmptyMessage({
                isLoading: false,
                error: null,
                hasOnChainRows: false,
            })
        ).toBe('No subnets found');
    });
});
