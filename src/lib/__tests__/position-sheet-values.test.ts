import {
    positionChartHeadline,
    positionSheetAmounts,
    positionSheetFigures,
} from '@/src/lib/position-sheet-values';
import { FREE_TAO_SIDE } from '@/src/lib/swap/sides';
import { sideUsdRate } from '@/src/lib/swap/usd-mode';
import { valueHoldings } from '@/src/lib/holdings-valuation';
import { resolveSpotPrices } from '@/src/lib/swap/spot-prices';
import { walletHoldingFigures, walletPositionTarget } from '@/src/lib/wallet/holding-figures';
import { USD_META } from '@/src/lib/fiat-currencies';
import { ONE } from '@/src/lib/swap/rational';

const RAO = 1_000_000_000n;

const settled = {
    portfolioLoading: false,
    totalAlphaRao: 12_000_000_000n,
    isRoot: false,
    priceRao: 50_000_000n as bigint | undefined,
    networkHasUsd: true,
    usdSettled: true,
    usdUsable: true,
};

describe('position sheet figures', () => {
    it('shows every figure once the stake and the price are known', () => {
        expect(positionSheetFigures(settled)).toEqual({
            stake: 'value',
            tao: 'value',
            usd: 'value',
            valuationAvailable: true,
        });
    });

    it('draws skeletons while the first stake load is still running', () => {
        expect(
            positionSheetFigures({ ...settled, portfolioLoading: true, totalAlphaRao: 0n })
        ).toEqual({
            stake: 'loading',
            tao: 'loading',
            usd: 'loading',
            valuationAvailable: true,
        });
    });

    it('keeps showing a known stake through a background refresh', () => {
        expect(positionSheetFigures({ ...settled, portfolioLoading: true }).stake).toBe('value');
    });

    it('says unavailable, never $0.00, when the USD feed is dead', () => {
        expect(positionSheetFigures({ ...settled, usdUsable: false }).usd).toBe('unavailable');
    });

    it('does not wait forever for a feed that answered with an error', () => {
        expect(positionSheetFigures({ ...settled, usdSettled: false }).usd).toBe('loading');
        expect(positionSheetFigures({ ...settled, usdUsable: false }).usd).not.toBe('loading');
    });

    it('cannot value a subnet position without its price, but Root is TAO already', () => {
        expect(positionSheetFigures({ ...settled, priceRao: undefined })).toEqual({
            stake: 'value',
            tao: 'unavailable',
            usd: 'unavailable',
            valuationAvailable: false,
        });
        expect(positionSheetFigures({ ...settled, priceRao: 0n }).valuationAvailable).toBe(false);
        expect(positionSheetFigures({ ...settled, priceRao: undefined, isRoot: true }).tao).toBe(
            'value'
        );
    });

    it('hides the USD row only on a network with no USD price at all', () => {
        expect(positionSheetFigures({ ...settled, networkHasUsd: false }).usd).toBe('hidden');
        expect(
            positionSheetFigures({ ...settled, networkHasUsd: true, usdUsable: false }).usd
        ).toBe('unavailable');
    });
});

const holdingOf = (netuid: number, alphaRao: bigint, taoValueRao: bigint | null) => ({
    netuid,
    alphaRao,
    taoValueRao,
    share: null,
    positions: [],
});

describe('position sheet amounts', () => {
    it('states the holding from rao, rounded down, four places and cents', () => {
        // 10.999999999 α at 0.25 τ: worth 2.74999999975 τ, cut; × $400 = $1,099.9999999.
        expect(
            positionSheetAmounts({
                netuid: 7,
                holding: holdingOf(7, 10_999_999_999n, 2_749_999_999n),
                priceRao: 250_000_000n,
                taoUsdPrice: 400,
                fx: ONE,
                fiat: USD_META,
            })
        ).toEqual({ stake: '10.9999', tao: '2.7499', usd: '$1,099.99' });
        // No price: no worth in either money. No TAO/USD: no dollars.
        expect(
            positionSheetAmounts({
                netuid: 7,
                holding: holdingOf(7, RAO, null),
                priceRao: undefined,
                taoUsdPrice: 400,
                fx: ONE,
                fiat: USD_META,
            })
        ).toEqual({ stake: '1.0000', tao: null, usd: null });
        expect(
            positionSheetAmounts({
                netuid: 0,
                holding: holdingOf(0, RAO, RAO),
                priceRao: RAO,
                taoUsdPrice: 0,
                fx: ONE,
                fiat: USD_META,
            }).usd
        ).toBeNull();
    });

    it('reads a holding that is gone as nothing, worth nothing — never a blank', () => {
        expect(
            positionSheetAmounts({
                netuid: 7,
                holding: null,
                priceRao: 250_000_000n,
                taoUsdPrice: 400,
                fx: ONE,
                fiat: USD_META,
            })
        ).toEqual({ stake: '0.0000', tao: '0.0000', usd: '$0.00' });
    });

    it('opens on the very figures the wallet row shows for the holding', () => {
        const spot = resolveSpotPrices({ '7': 0.3 }, { '7': 281_234_567n }, true);
        const { subnets } = valueHoldings({
            basketRao: 0n,
            minStakeRao: 1n,
            unstakedRao: 5n,
            stakes: [
                { netuid: 0, hotkey: 'r', stakeRao: 3_141_592_653n },
                { netuid: 7, hotkey: 'a', stakeRao: 123_456_789_012n },
                { netuid: 7, hotkey: 'b', stakeRao: 987_654_321n },
            ],
            spot,
            chainPricesObservedAt: 1,
            screenerObservedAt: 1,
            walletObservedAt: 1,
        });
        // Exactly as the wallet screen builds its rate and its rows.
        const taoUsdRate = sideUsdRate(FREE_TAO_SIDE, {}, 437.25, ONE);
        for (const holding of subnets) {
            const target = walletPositionTarget({
                netuid: holding.netuid,
                presentationSubnets: [],
                pricesRao: spot.rao,
                holdings: subnets,
            });
            expect(target.holding).toBe(holding);
            const sheet = positionSheetAmounts({
                netuid: holding.netuid,
                holding: target.holding,
                priceRao: target.priceRao,
                taoUsdPrice: 437.25,
                fx: ONE,
                fiat: USD_META,
            });
            const row = (isUsd: boolean) =>
                walletHoldingFigures({
                    netuid: holding.netuid,
                    alphaRao: holding.alphaRao,
                    pricesRao: spot.rao,
                    taoUsdRate,
                    taoUsdPrice: 437.25,
                    fx: ONE,
                    fiat: USD_META,
                    isUsd,
                    tokenSymbol: 'ζ',
                }).value;
            expect(`${sheet.tao} τ`).toBe(row(false));
            expect(sheet.usd).toBe(row(true));
        }
    });
});

describe('the position a wallet row opens', () => {
    it('is named by the presentation, and priced and held exactly as the row', () => {
        const holding = holdingOf(7, RAO, RAO / 4n);
        expect(
            walletPositionTarget({
                netuid: 7,
                presentationSubnets: [{ netuid: 7, subnetName: 'Seven', tokenSymbol: 'ζ' }],
                pricesRao: { '7': 250_000_000n },
                holdings: [holdingOf(3, RAO, RAO), holding],
            })
        ).toEqual({
            netuid: 7,
            subnetName: 'Seven',
            priceRao: 250_000_000n,
            holding,
            symbol: 'ζ',
        });
        expect(
            walletPositionTarget({
                netuid: 9,
                presentationSubnets: [],
                pricesRao: {},
                holdings: [],
            })
        ).toEqual({
            netuid: 9,
            subnetName: 'Subnet 9',
            priceRao: undefined,
            holding: null,
            symbol: 'α',
        });
    });
});

describe('the position chart headline', () => {
    const base = {
        hasData: true,
        scrubbedValue: null,
        mode: 'stake' as 'stake' | 'tao' | 'usd',
        usdAvailable: true,
        valuationAvailable: true,
        stakeText: '10.9999',
        taoText: '2.7499' as string | null,
        usdText: '$1,099.99' as string | null,
        stakeUnit: 'ζ',
        fiat: USD_META,
    };

    it('states the live figure in the chosen unit', () => {
        expect(positionChartHeadline(base)).toBe('10.9999 ζ');
        expect(positionChartHeadline({ ...base, mode: 'tao' })).toBe('2.7499 τ');
        expect(positionChartHeadline({ ...base, mode: 'usd' })).toBe('$1,099.99');
    });

    it('says "—" for what is unknown, never "$0.00", a blank or "null"', () => {
        expect(positionChartHeadline({ ...base, hasData: false })).toBe('—');
        expect(positionChartHeadline({ ...base, mode: 'usd', usdAvailable: false })).toBe('—');
        expect(positionChartHeadline({ ...base, mode: 'tao', valuationAvailable: false })).toBe(
            '—'
        );
        expect(positionChartHeadline({ ...base, mode: 'tao', taoText: null })).toBe('—');
        expect(positionChartHeadline({ ...base, mode: 'usd', usdText: null })).toBe('—');
        // The stake is known without a price.
        expect(positionChartHeadline({ ...base, valuationAvailable: false })).toBe('10.9999 ζ');
    });

    it('states the moment under a finger at the history’s own precision', () => {
        expect(positionChartHeadline({ ...base, scrubbedValue: 12.345678 })).toBe('12.3457 ζ');
        // The live figure's shape, whatever the magnitude.
        expect(positionChartHeadline({ ...base, scrubbedValue: 123_456.789 })).toBe(
            '123,456.7890 ζ'
        );
        expect(positionChartHeadline({ ...base, mode: 'usd', scrubbedValue: 12.3456 })).toBe(
            '$12.35'
        );
    });
});
