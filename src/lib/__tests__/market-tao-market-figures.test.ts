import { taoMarketFigures } from '../market/tao-market-figures';
import { fiatMeta, USD_META } from '@/src/lib/fiat-currencies';
import { formatCompactNumber, NO_FIGURE } from '@/src/lib/format-utils';
import type { TaoMetrics } from '@/src/types';

// The live /current answer of 2026-10-29, as the API sends it.
const LIVE: TaoMetrics = {
    timestamp: '2026-10-29T03:22:19.233000Z',
    price: 246.59131685757075,
    market_cap: 2877467057.403146,
    max_supply: 21000000.0,
    circulating_supply: 11668971.0,
    total_supply: 21000000.0,
    volume_24h: 134862355.7047541,
    volume_change_24h: 12.4717,
    percent_change_24h: -4.35474066,
    fdv: 5178417654.01,
    max_block_number: 9386709,
};

describe('taoMarketFigures', () => {
    it('states the live figures in USD', () => {
        expect(taoMarketFigures(LIVE, 1, USD_META)).toEqual({
            marketCap: formatCompactNumber(2877467057.403146, USD_META),
            fullyDiluted: formatCompactNumber(5178417654.01, USD_META),
            volume24h: formatCompactNumber(134862355.7047541, USD_META),
            volumeChange: { text: '+12.5%', up: true },
            circulating: '11.67M τ',
            supplyCaption: 'of 21M · 55.56%',
            supplyBps: 5556,
        });
    });

    it('values the market totals in the chosen currency at its rate', () => {
        const eur = fiatMeta('eur');
        const figures = taoMarketFigures(LIVE, 0.5, eur);
        expect(figures.marketCap).toBe(formatCompactNumber(2877467057.403146 * 0.5, eur));
        // Amounts of TAO are not money: the rate leaves them as they are.
        expect(figures.circulating).toBe('11.67M τ');
    });

    it('shows no money figure without a usable rate, never a dollar one', () => {
        for (const rate of [null, 0, -1, Number.NaN]) {
            const figures = taoMarketFigures(LIVE, rate, USD_META);
            expect(figures.marketCap).toBe(NO_FIGURE);
            expect(figures.fullyDiluted).toBe(NO_FIGURE);
            expect(figures.volume24h).toBe(NO_FIGURE);
            expect(figures.circulating).toBe('11.67M τ');
        }
    });

    it('stands each figure only on a real number of its own', () => {
        // The feed is checked for its price alone: anything else may be missing or broken.
        const broken = {
            ...LIVE,
            market_cap: undefined,
            fdv: Number.NaN,
            volume_24h: -5,
            volume_change_24h: undefined,
            circulating_supply: 22000000,
        } as unknown as TaoMetrics;
        expect(taoMarketFigures(broken, 1, USD_META)).toEqual({
            marketCap: NO_FIGURE,
            fullyDiluted: NO_FIGURE,
            volume24h: NO_FIGURE,
            volumeChange: null,
            circulating: NO_FIGURE,
            supplyCaption: null,
            supplyBps: null,
        });
    });

    it('signs a falling volume down', () => {
        expect(
            taoMarketFigures({ ...LIVE, volume_change_24h: -3.21 }, 1, USD_META).volumeChange
        ).toEqual({
            text: '-3.2%',
            up: false,
        });
    });
});
