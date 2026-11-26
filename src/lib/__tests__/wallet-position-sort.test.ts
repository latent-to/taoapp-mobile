import { decodeWalletPositionSort, sortWalletPositions } from '../wallet/position-sort';
import { valueHoldings, type HoldingSubnet } from '../holdings-valuation';

const holding = (netuid: number, taoValueRao: bigint | null): HoldingSubnet =>
    Object.freeze({ netuid, taoValueRao, alphaRao: 1n, share: null, positions: [] });
const ids = (items: readonly HoldingSubnet[]) => items.map(item => item.netuid);
const metadata = new Map([
    [1, { subnetName: 'Zulu' }],
    [2, { subnetName: 'alpha' }],
    [3, { subnetName: 'ALPHA' }],
    [4, { subnetName: 'Écho' }],
    [5, { subnetName: '  ' }],
]);

describe('wallet position order', () => {
    it('compares exact rao beyond Number precision, with deterministic equal-value ties', () => {
        const huge = 2n ** 60n;
        const input = Object.freeze([holding(3, huge), holding(2, huge), holding(1, huge + 1n)]);
        const sorted = sortWalletPositions(input, metadata, 'value');
        expect(ids(sorted)).toEqual([1, 2, 3]);
        expect(ids(input)).toEqual([3, 2, 1]);
        expect(sorted[0]).toBe(input[2]);
    });

    it('puts unknown worth after known zero, with unknown ties by subnet ID', () => {
        const input = [holding(3, null), holding(2, 0n), holding(1, null), holding(4, 1n)];
        expect(ids(sortWalletPositions(input, metadata, 'value'))).toEqual([4, 2, 1, 3]);
    });

    it('sorts IDs numerically including Root and IDs above 128, regardless of price', () => {
        const input = [holding(256, 99n), holding(10, 4n), holding(2, null), holding(0, 1n)];
        expect(ids(sortWalletPositions(input, metadata, 'netuid'))).toEqual([0, 2, 10, 256]);
    });

    it('sorts visible names naturally and case/accent insensitively, with ID ties', () => {
        const input = [
            holding(10, null),
            holding(3, 1n),
            holding(4, null),
            holding(2, 9n),
            holding(1, 0n),
            holding(5, 7n),
            holding(0, 1n),
        ];
        expect(ids(sortWalletPositions(input, metadata, 'name'))).toEqual([2, 3, 4, 0, 5, 10, 1]);
        expect(
            ids(sortWalletPositions([holding(10, 1n), holding(2, 1n)], new Map(), 'name'))
        ).toEqual([2, 10]);
    });

    it('keeps the same order when the source order changes but values do not', () => {
        const input = [holding(3, 9n), holding(1, 9n), holding(2, 9n)];
        for (const mode of [
            'value',
            'value-asc',
            'name',
            'name-desc',
            'netuid',
            'netuid-desc',
        ] as const) {
            expect(ids(sortWalletPositions(input, metadata, mode))).toEqual(
                ids(sortWalletPositions([...input].reverse(), metadata, mode))
            );
        }
    });

    it('orders the aggregate holding rather than individual validators and keeps dust out', () => {
        const rao = 1_000_000_000n;
        const valued = valueHoldings({
            unstakedRao: 100n * rao,
            basketRao: 200n * rao,
            stakes: [
                { netuid: 1, hotkey: 'a', stakeRao: 3n * rao },
                { netuid: 2, hotkey: 'b', stakeRao: 5n * rao },
                { netuid: 1, hotkey: 'c', stakeRao: 3n * rao },
                { netuid: 3, hotkey: 'd', stakeRao: 1n },
            ],
            spot: {
                rao: { '1': rao, '2': rao, '3': rao },
                source: { '1': 'live', '2': 'live', '3': 'live' },
            },
            minStakeRao: 2n,
            chainPricesObservedAt: 1,
            screenerObservedAt: 1,
            walletObservedAt: 1,
        });
        expect(ids(sortWalletPositions(valued.subnets, metadata, 'value'))).toEqual([1, 2]);
        expect(valued.subnets[0].positions).toHaveLength(2);
        expect(valued.totalRao).toBe(311n * rao + 1n);
    });

    it('reverses value order exactly without bringing unknown valuations to the top', () => {
        const huge = 2n ** 60n;
        const input = Object.freeze([
            holding(5, null),
            holding(4, huge + 1n),
            holding(3, huge),
            holding(2, huge),
            holding(1, 0n),
            holding(6, null),
        ]);
        expect(ids(sortWalletPositions(input, metadata, 'value-asc'))).toEqual([1, 2, 3, 4, 5, 6]);
        expect(ids(sortWalletPositions(input, metadata, 'value'))).toEqual([4, 2, 3, 1, 5, 6]);
    });

    it('reverses numeric IDs including Root and numbers above 128', () => {
        const input = [holding(0, null), holding(2, 2n), holding(10, 1n), holding(256, 0n)];
        expect(ids(sortWalletPositions(input, metadata, 'netuid-desc'))).toEqual([256, 10, 2, 0]);
    });

    it('reverses names with natural numbers, keeping equivalent-name ties stable', () => {
        const input = [
            holding(2, 1n),
            holding(3, null),
            holding(1, 0n),
            holding(10, 1n),
            holding(5, 1n),
            holding(0, 1n),
        ];
        expect(ids(sortWalletPositions(input, metadata, 'name-desc'))).toEqual([1, 10, 5, 0, 2, 3]);
    });

    it('handles empty and single-position portfolios', () => {
        expect(sortWalletPositions([], metadata, 'value')).toEqual([]);
        const item = holding(0, 1n);
        expect(sortWalletPositions([item], metadata, 'name')).toEqual([item]);
    });
});

describe('stored position order', () => {
    it.each(['value', 'value-asc', 'netuid', 'netuid-desc', 'name', 'name-desc'] as const)(
        'keeps %s',
        value => {
            expect(decodeWalletPositionSort(value)).toBe(value);
        }
    );
    it.each([null, undefined, '', 'price', 0, false, {}, []])(
        'rejects invalid storage %p',
        value => {
            expect(decodeWalletPositionSort(value)).toBe('value');
        }
    );
});
