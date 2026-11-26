import { USD_META } from '@/src/lib/fiat-currencies';
import type { SubnetScreenerItem } from '@/src/types/api';
import {
    ALL_COLUMNS,
    buildDisplayRows,
    displayRowEquals,
    formatColumnValue,
    USD_COLUMN_KEYS,
    type DisplayRow,
} from '../columns';

const column = (key: keyof SubnetScreenerItem) => {
    const found = ALL_COLUMNS.find(c => c.key === key);
    if (!found) throw new Error(`No such column: ${String(key)}`);
    return found;
};

const item = (fields: Partial<SubnetScreenerItem>) => fields as SubnetScreenerItem;

const tao = { isUsdMode: false, taoUsdPrice: 0, fiat: USD_META, fxNumber: 1 };
const usd = { isUsdMode: true, taoUsdPrice: 200, fiat: USD_META, fxNumber: 1 };

describe('USD column set', () => {
    it('is exactly the fourteen τ-denominated figures', () => {
        // The snapshot makes an accidental flag flip loud. Adding a real USD
        // column means updating this list consciously.
        expect(Array.from(USD_COLUMN_KEYS).sort()).toEqual([
            'ath_60d',
            'atl_60d',
            'buy_volume_tao_1d',
            'fdv_tao',
            'market_cap_tao',
            'net_volume_tao_1h',
            'net_volume_tao_24h',
            'net_volume_tao_7d',
            'price',
            'realized_pnl_tao',
            'sell_volume_tao_1d',
            'tao_in',
            'total_volume_tao_1d',
            'unrealized_pnl_tao',
        ]);
    });
});

describe('formatColumnValue', () => {
    it('formats a price in τ with four decimals and in USD compactly', () => {
        expect(formatColumnValue(item({ price: 0.0944 }), column('price'), tao)).toEqual({
            text: '0.0944',
            tone: 'neutral',
        });
        expect(formatColumnValue(item({ price: 0.0944 }), column('price'), usd)).toEqual({
            text: '$18.88',
            tone: 'neutral',
        });
        expect(formatColumnValue(item({ price: 0 }), column('price'), tao).text).toBe('-');
    });

    it('formats numbers compactly, converting only the flagged columns', () => {
        expect(
            formatColumnValue(item({ market_cap_tao: 555_000 }), column('market_cap_tao'), tao)
        ).toEqual({ text: '555K', tone: 'neutral' });
        expect(
            formatColumnValue(item({ market_cap_tao: 555_000 }), column('market_cap_tao'), usd)
        ).toEqual({ text: '$111M', tone: 'neutral' });
        // Not flagged: the USD toggle must leave it alone.
        expect(formatColumnValue(item({ hhi: 1234 }), column('hhi'), usd)).toEqual({
            text: '1K',
            tone: 'neutral',
        });
    });

    it('says it does not know a dollar figure on a dead feed, never prints τ as $', () => {
        // taoUsdPrice 0 must not print the τ amount with a "$" ("$555K").
        for (const key of ['market_cap_tao', 'price'] as const) {
            expect(
                formatColumnValue(item({ market_cap_tao: 555_000, price: 0.05 }), column(key), {
                    isUsdMode: true,
                    taoUsdPrice: 0,
                    fiat: USD_META,
                    fxNumber: 1,
                })
            ).toEqual({ text: '—', tone: 'neutral' });
        }
        // TAO mode never needed the price.
        expect(
            formatColumnValue(item({ market_cap_tao: 555_000 }), column('market_cap_tao'), {
                isUsdMode: false,
                taoUsdPrice: 0,
                fiat: USD_META,
                fxNumber: 1,
            }).text
        ).not.toBe('—');
    });

    it('formats percentages plainly and changes with sign and tone', () => {
        expect(
            formatColumnValue(item({ emission_pct: 3.456 }), column('emission_pct'), tao)
        ).toEqual({ text: '3.46%', tone: 'neutral' });
        expect(
            formatColumnValue(
                item({ price_1d_pct_change: -1.7 }),
                column('price_1d_pct_change'),
                usd
            )
        ).toEqual({ text: '-1.7%', tone: 'down' });
        expect(
            formatColumnValue(item({ price_1d_pct_change: 0 }), column('price_1d_pct_change'), tao)
        ).toEqual({ text: '+0.0%', tone: 'up' });
    });

    it('falls back to a dash for missing values and names for text', () => {
        expect(formatColumnValue(item({}), column('market_cap_tao'), tao).text).toBe('-');
        expect(
            formatColumnValue(item({ subnet_name: 'Chutes' }), column('subnet_name'), usd)
        ).toEqual({ text: 'Chutes', tone: 'neutral' });
        expect(formatColumnValue(item({}), column('subnet_name'), tao).text).toBe('-');
    });
});

describe('buildDisplayRows', () => {
    const rows = [
        item({ netuid: 64, subnet_name: 'Chutes', price: 0.0694, market_cap_tao: 430_000 }),
    ];
    const columns = [column('subnet_name'), column('price'), column('market_cap_tao')];

    it('gives every visible column a formatted cell', () => {
        const [row] = buildDisplayRows(rows, columns, usd);
        expect(Object.keys(row.cells).sort()).toEqual(['market_cap_tao', 'price', 'subnet_name']);
        expect(row.item).toBe(rows[0]);
    });

    it('is price-independent in TAO mode — the memo bail the table relies on', () => {
        const cheap = buildDisplayRows(rows, columns, {
            isUsdMode: false,
            taoUsdPrice: 200,
            fiat: USD_META,
            fxNumber: 1,
        });
        const dear = buildDisplayRows(rows, columns, {
            isUsdMode: false,
            taoUsdPrice: 500,
            fiat: USD_META,
            fxNumber: 1,
        });
        expect(cheap).toEqual(dear);
    });

    it('moves with the price in USD mode', () => {
        const cheap = buildDisplayRows(rows, columns, {
            isUsdMode: true,
            taoUsdPrice: 200,
            fiat: USD_META,
            fxNumber: 1,
        });
        const dear = buildDisplayRows(rows, columns, {
            isUsdMode: true,
            taoUsdPrice: 500,
            fiat: USD_META,
            fxNumber: 1,
        });
        expect(cheap[0].cells.price.text).not.toBe(dear[0].cells.price.text);
    });
});

describe('displayRowEquals', () => {
    const subnet = item({ netuid: 4, price: 0.0579 });
    const row = (cells: DisplayRow['cells'], of = subnet): DisplayRow => ({ item: of, cells });

    it('treats freshly built rows with the same content as equal', () => {
        const a = row({ price: { text: '0.0579', tone: 'neutral' } });
        const b = row({ price: { text: '0.0579', tone: 'neutral' } });
        expect(a).not.toBe(b);
        expect(displayRowEquals(a, b)).toBe(true);
    });

    it('sees a tone flip even when the text is unchanged', () => {
        // A change crossing zero can print the same string; the colour moved.
        expect(
            displayRowEquals(
                row({ price_1d_pct_change: { text: '0.0%', tone: 'up' } }),
                row({ price_1d_pct_change: { text: '0.0%', tone: 'down' } })
            )
        ).toBe(false);
    });

    it('sees a new item, a changed text and a changed column set', () => {
        const base = row({ price: { text: '0.0579', tone: 'neutral' } });
        expect(displayRowEquals(base, row(base.cells, item({ netuid: 4 })))).toBe(false);
        expect(displayRowEquals(base, row({ price: { text: '0.0580', tone: 'neutral' } }))).toBe(
            false
        );
        expect(
            displayRowEquals(
                base,
                row({
                    price: { text: '0.0579', tone: 'neutral' },
                    fdv_tao: { text: '1K', tone: 'neutral' },
                })
            )
        ).toBe(false);
        // Same count, different columns: one swapped for another in the picker.
        expect(displayRowEquals(base, row({ fdv_tao: { text: '0.0579', tone: 'neutral' } }))).toBe(
            false
        );
    });
});
