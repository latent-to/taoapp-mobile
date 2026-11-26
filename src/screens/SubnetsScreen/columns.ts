/**
 * The screener's column catalogue: every column the detailed table can draw, the set a
 * fresh install starts with, and the sections the Table view sheet groups them into.
 */
import { groupThousands } from '@/src/lib/group-thousands';
import type { FiatMeta } from '@/src/lib/fiat-currencies';
import { fiatPerTaoNumber } from '@/src/lib/currency-preference';
import type { SubnetScreenerItem } from '@/src/types/api';
import { formatCompactNumber, formatPercentChange } from '@/src/lib/format-utils';

export type ColumnType = 'text' | 'price' | 'number' | 'percentage' | 'percentage_change';

export interface ScreenerColumn {
    key: keyof SubnetScreenerItem;
    title: string;
    /**
     * The table header's own word, where the full title would not stand in one line
     * over its figures. The sheet and the screen reader keep the full title.
     */
    header?: string;
    /** The width until the table has measured what the column holds, and never after. */
    width: number;
    type: ColumnType;
    /** A τ figure the USD toggle converts. The flag here is the only list. */
    usdConvertible?: true;
}

// Define all available columns with their configurations
export const ALL_COLUMNS: ScreenerColumn[] = [
    { key: 'subnet_name', title: 'Name', width: 80, type: 'text' },
    { key: 'price', title: 'Price', width: 80, type: 'price', usdConvertible: true },
    { key: 'market_cap_tao', title: 'MC', width: 80, type: 'number', usdConvertible: true },
    { key: 'fdv_tao', title: 'FDV', width: 100, type: 'number', usdConvertible: true },
    { key: 'emission_pct', title: 'Emission', width: 90, type: 'percentage' },
    {
        key: 'price_1h_pct_change',
        title: '1h %',
        width: 90,
        type: 'percentage_change',
    },
    {
        key: 'price_1d_pct_change',
        title: '24h %',
        width: 90,
        type: 'percentage_change',
    },
    {
        key: 'price_7d_pct_change',
        title: '7d %',
        width: 90,
        type: 'percentage_change',
    },
    {
        key: 'price_1m_pct_change',
        title: '1m %',
        width: 90,
        type: 'percentage_change',
    },
    {
        key: 'buy_volume_tao_1d',
        title: 'Buy Vol 24h',
        header: 'Buy 24h',
        width: 120,
        type: 'number',
        usdConvertible: true,
    },
    {
        key: 'sell_volume_tao_1d',
        title: 'Sell Vol 24h',
        header: 'Sell 24h',
        width: 120,
        type: 'number',
        usdConvertible: true,
    },
    {
        key: 'total_volume_tao_1d',
        title: 'Total Vol 24h',
        header: 'Vol 24h',
        width: 130,
        type: 'number',
        usdConvertible: true,
    },
    {
        key: 'net_volume_tao_1h',
        title: 'Net Vol 1h',
        header: 'Net 1h',
        width: 110,
        type: 'number',
        usdConvertible: true,
    },
    {
        key: 'net_volume_tao_24h',
        title: 'Net Vol 24h',
        header: 'Net 24h',
        width: 120,
        type: 'number',
        usdConvertible: true,
    },
    {
        key: 'net_volume_tao_7d',
        title: 'Net Vol 7d',
        header: 'Net 7d',
        width: 120,
        type: 'number',
        usdConvertible: true,
    },
    {
        key: 'buy_volume_pct_change',
        title: 'Buy Vol % Change',
        header: 'Buy Δ',
        width: 120,
        type: 'percentage_change',
    },
    {
        key: 'sell_volume_pct_change',
        title: 'Sell Vol % Change',
        header: 'Sell Δ',
        width: 120,
        type: 'percentage_change',
    },
    {
        key: 'total_volume_pct_change',
        title: 'Total Vol % Change',
        header: 'Vol Δ',
        width: 130,
        type: 'percentage_change',
    },
    {
        key: 'alpha_emitted_pct',
        title: 'Alpha Emitted %',
        header: 'Emitted',
        width: 110,
        type: 'percentage',
    },
    { key: 'alpha_circ', title: 'Alpha Circ', header: 'Circ', width: 100, type: 'number' },
    { key: 'alpha_in', title: 'Alpha In', width: 80, type: 'number' },
    { key: 'alpha_out', title: 'Alpha Out', width: 80, type: 'number' },
    { key: 'tao_in', title: 'TAO In', width: 80, type: 'number', usdConvertible: true },
    { key: 'root_prop', title: 'Root Prop', header: 'Root %', width: 90, type: 'percentage' },
    { key: 'alpha_prop', title: 'Alpha Prop', header: 'Alpha %', width: 90, type: 'percentage' },
    {
        key: 'realized_pnl_tao',
        title: 'Realized PnL',
        header: 'PnL',
        width: 100,
        type: 'number',
        usdConvertible: true,
    },
    {
        key: 'unrealized_pnl_tao',
        title: 'Unrealized PnL',
        header: 'uPnL',
        width: 120,
        type: 'number',
        usdConvertible: true,
    },
    { key: 'ath_60d', title: 'ATH 60d', width: 80, type: 'price', usdConvertible: true },
    { key: 'atl_60d', title: 'ATL 60d', width: 80, type: 'price', usdConvertible: true },
    {
        key: 'gini_coeff_top_100',
        title: 'Gini Coeff',
        header: 'Gini',
        width: 100,
        type: 'number',
    },
    { key: 'hhi', title: 'HHI', width: 60, type: 'number' },
];

export const STORAGE_KEY = 'subnet_screener_visible_columns';

/** The starting set — first launch, the storage fallback and the Default action all read this. */
export const DEFAULT_VISIBLE_COLUMNS = [
    'subnet_name',
    'price',
    'market_cap_tao',
    'emission_pct',
    'price_1d_pct_change',
    'total_volume_tao_1d',
];

/** The picker's grouping. Every ALL_COLUMNS key appears exactly once. */
const COLUMN_SECTION_KEYS: Array<{ title: string; keys: Array<keyof SubnetScreenerItem> }> = [
    {
        title: 'General',
        keys: ['subnet_name', 'price', 'market_cap_tao', 'fdv_tao', 'emission_pct'],
    },
    {
        title: 'Price change',
        keys: [
            'price_1h_pct_change',
            'price_1d_pct_change',
            'price_7d_pct_change',
            'price_1m_pct_change',
            'ath_60d',
            'atl_60d',
        ],
    },
    {
        title: 'Volume',
        keys: [
            'buy_volume_tao_1d',
            'sell_volume_tao_1d',
            'total_volume_tao_1d',
            'net_volume_tao_1h',
            'net_volume_tao_24h',
            'net_volume_tao_7d',
            'buy_volume_pct_change',
            'sell_volume_pct_change',
            'total_volume_pct_change',
        ],
    },
    {
        title: 'Alpha',
        keys: ['alpha_emitted_pct', 'alpha_circ', 'alpha_in', 'alpha_out', 'tao_in'],
    },
    { title: 'PnL', keys: ['realized_pnl_tao', 'unrealized_pnl_tao'] },
    { title: 'Distribution', keys: ['root_prop', 'alpha_prop', 'gini_coeff_top_100', 'hhi'] },
];

export const COLUMN_SECTIONS = COLUMN_SECTION_KEYS.map(section => ({
    title: section.title,
    data: section.keys.map(key => {
        const column = ALL_COLUMNS.find(c => c.key === key);
        if (!column) throw new Error(`Unknown column in picker sections: ${String(key)}`);
        return column;
    }),
}));

// A column added to ALL_COLUMNS but not to a section would silently vanish from the
// picker; better to fail loudly at module load, where a unit test also trips over it.
if (COLUMN_SECTIONS.reduce((n, section) => n + section.data.length, 0) !== ALL_COLUMNS.length) {
    throw new Error('Column picker sections do not cover ALL_COLUMNS exactly once');
}

/** Derived from the flags above — adding a USD column is one property, nowhere else. */
export const USD_COLUMN_KEYS: ReadonlySet<keyof SubnetScreenerItem> = new Set(
    ALL_COLUMNS.filter(column => column.usdConvertible).map(column => column.key)
);

export type CellTone = 'neutral' | 'up' | 'down';

/**
 * The one formatter behind every screener cell, detailed and simple alike.
 * Pure, so its output — the exact strings the UI shows — is pinned by unit tests,
 * and a future row model can precompute it. Compact numbers always use zero decimals.
 */
export function formatColumnValue(
    item: SubnetScreenerItem,
    column: ScreenerColumn,
    display: { isUsdMode: boolean; taoUsdPrice: number; fiat: FiatMeta; fxNumber: number | null }
): { text: string; tone: CellTone } {
    const value = item[column.key];
    const convertible = USD_COLUMN_KEYS.has(column.key);
    const isCurrency = display.isUsdMode && typeof value === 'number' && convertible;
    // A τ amount printed with a currency sign is a lie, not a blink: without a usable
    // price — or exchange rate — the cell says it does not know, the way the market band
    // and the sheet do.
    const perTao = isCurrency ? fiatPerTaoNumber(display.taoUsdPrice, display.fxNumber) : null;
    if (isCurrency && perTao === null) {
        return { text: '—', tone: 'neutral' };
    }
    const convertedValue = isCurrency && perTao !== null ? (value as number) * perTao : value;

    switch (column.type) {
        case 'text':
            return { text: String(value || '-'), tone: 'neutral' };
        case 'price':
            return {
                text:
                    typeof convertedValue === 'number' && convertedValue > 0
                        ? isCurrency
                            ? formatCompactNumber(convertedValue, display.fiat, 2)
                            : groupThousands(convertedValue.toFixed(4))
                        : '-',
                tone: 'neutral',
            };
        case 'number':
            return {
                text:
                    typeof convertedValue === 'number'
                        ? formatCompactNumber(convertedValue, isCurrency ? display.fiat : false, 0)
                        : '-',
                tone: 'neutral',
            };
        case 'percentage':
            return {
                text: typeof value === 'number' ? value.toFixed(2) + '%' : '-',
                tone: 'neutral',
            };
        case 'percentage_change': {
            const change = typeof value === 'number' ? value : 0;
            return { text: formatPercentChange(change), tone: change >= 0 ? 'up' : 'down' };
        }
    }
}

export interface DisplayCell {
    text: string;
    tone: CellTone;
}

/** A screener row with every visible cell already formatted to a string. */
export interface DisplayRow {
    item: SubnetScreenerItem;
    cells: Record<string, DisplayCell>;
}

/**
 * Whether two rows draw the same pixels: the same screener item and every
 * cell's text AND tone equal. Tone is compared on its own because a change
 * can cross zero while still printing the same string, and the colour is
 * the signal the column is read by.
 */
export function displayRowEquals(a: DisplayRow, b: DisplayRow): boolean {
    if (a.item !== b.item) return false;
    const keys = Object.keys(b.cells);
    if (keys.length !== Object.keys(a.cells).length) return false;
    return keys.every(key => {
        const before = a.cells[key];
        const after = b.cells[key];
        return before !== undefined && before.text === after.text && before.tone === after.tone;
    });
}

/**
 * Formats one pass over the data so rendering only reads strings. In TAO mode
 * the output is independent of the USD price by construction — the premise the
 * table's memoization stands on.
 */
export function buildDisplayRows(
    items: readonly SubnetScreenerItem[],
    columns: readonly ScreenerColumn[],
    display: { isUsdMode: boolean; taoUsdPrice: number; fiat: FiatMeta; fxNumber: number | null }
): DisplayRow[] {
    return items.map(item => {
        const cells: Record<string, DisplayCell> = {};
        for (const column of columns) {
            cells[column.key] = formatColumnValue(item, column, display);
        }
        return { item, cells };
    });
}

/**
 * What each detailed column is measured by, keyed like the columns.
 *
 * A figure column takes its longest text, so no figure is ever cut — with every digit
 * written as 0: the figures are tabular, so the shape is the width, and a price tick
 * that keeps the digit count leaves the sample, and the measured column, untouched.
 * A text column takes its median-length text: it is sized to the names most rows
 * carry, and the long tail of names truncates at its end instead of stretching the
 * column for everyone.
 */
export function columnSamples(
    rows: readonly DisplayRow[],
    textKeys: ReadonlySet<string>
): Record<string, string> {
    const byKey = new Map<string, string[]>();
    for (const row of rows) {
        for (const [key, cell] of Object.entries(row.cells)) {
            const texts = byKey.get(key);
            if (texts) texts.push(cell.text);
            else byKey.set(key, [cell.text]);
        }
    }
    const samples: Record<string, string> = {};
    for (const [key, texts] of byKey) {
        if (textKeys.has(key)) {
            const sorted = [...texts].sort((a, b) => a.length - b.length);
            samples[key] = sorted[Math.floor((sorted.length - 1) / 2)];
        } else {
            const longest = texts.reduce((a, b) => (b.length > a.length ? b : a), '');
            samples[key] = longest.replace(/[0-9]/g, '0');
        }
    }
    return samples;
}

/** Whether two sample sets would measure the same: every column, the same string. */
export function sameSamples(
    a: Readonly<Record<string, string>>,
    b: Readonly<Record<string, string>>
): boolean {
    const keys = Object.keys(a);
    return keys.length === Object.keys(b).length && keys.every(key => a[key] === b[key]);
}
