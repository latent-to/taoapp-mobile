/**
 * The fiat currencies the app can speak, as one curated table: the single source of a
 * currency's symbol, where it stands, how many minor-unit places it carries, and its
 * English name. Hermes ships no `Intl.supportedValuesOf` or `formatToParts`, so nothing
 * here is asked of Intl — the table is the authority, and a code outside it is not a
 * currency the app knows. It carries the fiat currencies the browser extension offers (the
 * ISO currencies CoinGecko quotes TAO in), less the IMF's SDR, which nobody holds.
 *
 * Symbols lean on the US-English convention the app's figures already use ($1,234.56):
 * single-sign currencies stand in front without a space; a lettered sign or a shared one
 * (kr, zł, CN¥, Rp) trails with a space, which `splitFigure` already reads as a unit.
 * Minor units are ISO 4217's.
 */

export interface FiatMeta {
    /** Lower-case ISO 4217 code — the stored and compared identity. */
    readonly code: string;
    /** What stands beside the digits: a sign or the code itself. */
    readonly symbol: string;
    /** True: `€1,234.56`. False: `1,234.56 kr` (always with a space). */
    readonly symbolFirst: boolean;
    /** Decimal places of the minor unit: 0 (JPY), 2 (USD), 3 (KWD). */
    readonly minorUnits: 0 | 2 | 3;
    readonly name: string;
}

/**
 * What a currency switch says to VoiceOver, by the currency's code ("Showing USD, tap for
 * TAO"): one wording for every figure that flips between TAO and the chosen fiat.
 */
export function currencySwitchLabel(fiatShown: boolean, fiat: Pick<FiatMeta, 'code'>): string {
    const code = fiat.code.toUpperCase();
    return fiatShown ? `Showing ${code}, tap for TAO` : `Showing TAO, tap for ${code}`;
}

/** Alphabetical by name; the default is named by DEFAULT_FIAT_CODE, not by position. */
export const FIAT_CURRENCIES: readonly FiatMeta[] = [
    { code: 'ars', symbol: 'AR$', symbolFirst: false, minorUnits: 2, name: 'Argentine Peso' },
    { code: 'aud', symbol: 'A$', symbolFirst: false, minorUnits: 2, name: 'Australian Dollar' },
    { code: 'bhd', symbol: 'BHD', symbolFirst: false, minorUnits: 3, name: 'Bahraini Dinar' },
    { code: 'bdt', symbol: '৳', symbolFirst: true, minorUnits: 2, name: 'Bangladeshi Taka' },
    { code: 'bmd', symbol: 'BMD', symbolFirst: false, minorUnits: 2, name: 'Bermudian Dollar' },
    { code: 'brl', symbol: 'R$', symbolFirst: false, minorUnits: 2, name: 'Brazilian Real' },
    { code: 'gbp', symbol: '£', symbolFirst: true, minorUnits: 2, name: 'British Pound' },
    { code: 'cad', symbol: 'CA$', symbolFirst: false, minorUnits: 2, name: 'Canadian Dollar' },
    { code: 'clp', symbol: 'CLP', symbolFirst: false, minorUnits: 0, name: 'Chilean Peso' },
    { code: 'cny', symbol: 'CN¥', symbolFirst: false, minorUnits: 2, name: 'Chinese Yuan' },
    { code: 'czk', symbol: 'Kč', symbolFirst: false, minorUnits: 2, name: 'Czech Koruna' },
    { code: 'dkk', symbol: 'kr', symbolFirst: false, minorUnits: 2, name: 'Danish Krone' },
    { code: 'eur', symbol: '€', symbolFirst: true, minorUnits: 2, name: 'Euro' },
    { code: 'gel', symbol: '₾', symbolFirst: true, minorUnits: 2, name: 'Georgian Lari' },
    { code: 'hkd', symbol: 'HK$', symbolFirst: false, minorUnits: 2, name: 'Hong Kong Dollar' },
    { code: 'huf', symbol: 'Ft', symbolFirst: false, minorUnits: 2, name: 'Hungarian Forint' },
    { code: 'inr', symbol: '₹', symbolFirst: true, minorUnits: 2, name: 'Indian Rupee' },
    { code: 'idr', symbol: 'Rp', symbolFirst: false, minorUnits: 2, name: 'Indonesian Rupiah' },
    { code: 'ils', symbol: '₪', symbolFirst: true, minorUnits: 2, name: 'Israeli New Shekel' },
    { code: 'jpy', symbol: '¥', symbolFirst: true, minorUnits: 0, name: 'Japanese Yen' },
    { code: 'kwd', symbol: 'KWD', symbolFirst: false, minorUnits: 3, name: 'Kuwaiti Dinar' },
    { code: 'myr', symbol: 'RM', symbolFirst: false, minorUnits: 2, name: 'Malaysian Ringgit' },
    { code: 'mxn', symbol: 'MX$', symbolFirst: false, minorUnits: 2, name: 'Mexican Peso' },
    { code: 'mmk', symbol: 'MMK', symbolFirst: false, minorUnits: 2, name: 'Myanmar Kyat' },
    { code: 'twd', symbol: 'NT$', symbolFirst: false, minorUnits: 2, name: 'New Taiwan Dollar' },
    { code: 'nzd', symbol: 'NZ$', symbolFirst: false, minorUnits: 2, name: 'New Zealand Dollar' },
    { code: 'ngn', symbol: '₦', symbolFirst: true, minorUnits: 2, name: 'Nigerian Naira' },
    { code: 'nok', symbol: 'kr', symbolFirst: false, minorUnits: 2, name: 'Norwegian Krone' },
    { code: 'pkr', symbol: 'PKR', symbolFirst: false, minorUnits: 2, name: 'Pakistani Rupee' },
    { code: 'php', symbol: '₱', symbolFirst: true, minorUnits: 2, name: 'Philippine Peso' },
    { code: 'pln', symbol: 'zł', symbolFirst: false, minorUnits: 2, name: 'Polish Złoty' },
    { code: 'rub', symbol: '₽', symbolFirst: false, minorUnits: 2, name: 'Russian Ruble' },
    { code: 'sar', symbol: 'SAR', symbolFirst: false, minorUnits: 2, name: 'Saudi Riyal' },
    { code: 'sgd', symbol: 'S$', symbolFirst: false, minorUnits: 2, name: 'Singapore Dollar' },
    { code: 'zar', symbol: 'ZAR', symbolFirst: false, minorUnits: 2, name: 'South African Rand' },
    { code: 'krw', symbol: '₩', symbolFirst: true, minorUnits: 0, name: 'South Korean Won' },
    { code: 'lkr', symbol: 'LKR', symbolFirst: false, minorUnits: 2, name: 'Sri Lankan Rupee' },
    { code: 'sek', symbol: 'kr', symbolFirst: false, minorUnits: 2, name: 'Swedish Krona' },
    { code: 'chf', symbol: 'CHF', symbolFirst: false, minorUnits: 2, name: 'Swiss Franc' },
    { code: 'thb', symbol: '฿', symbolFirst: true, minorUnits: 2, name: 'Thai Baht' },
    { code: 'try', symbol: '₺', symbolFirst: true, minorUnits: 2, name: 'Turkish Lira' },
    { code: 'aed', symbol: 'AED', symbolFirst: false, minorUnits: 2, name: 'UAE Dirham' },
    { code: 'uah', symbol: '₴', symbolFirst: true, minorUnits: 2, name: 'Ukrainian Hryvnia' },
    { code: 'usd', symbol: '$', symbolFirst: true, minorUnits: 2, name: 'US Dollar' },
    { code: 'vnd', symbol: '₫', symbolFirst: true, minorUnits: 0, name: 'Vietnamese Dong' },
];

export const DEFAULT_FIAT_CODE = 'usd';

const BY_CODE = new Map(FIAT_CURRENCIES.map(meta => [meta.code, meta]));

export const USD_META = BY_CODE.get(DEFAULT_FIAT_CODE) as FiatMeta;

/** The known currency behind a stored code; a code the table does not carry reads as USD. */
export function fiatMeta(code: string): FiatMeta {
    return BY_CODE.get(code.toLowerCase()) ?? USD_META;
}

/** Whether a code names a currency of the table, exactly as stored (lower-case). */
export function isKnownFiatCode(code: unknown): code is string {
    return typeof code === 'string' && BY_CODE.has(code);
}

/**
 * The flag beside a currency's name, as an emoji: the first two letters of an ISO 4217 code
 * are its issuer's ISO 3166 country code — EUR's EU is the reserved code the Union's flag
 * is drawn under — spelt in regional indicator letters.
 */
export function fiatFlag(meta: FiatMeta): string {
    return String.fromCodePoint(
        ...[...meta.code.slice(0, 2).toUpperCase()].map(
            letter => 0x1f1e6 + letter.charCodeAt(0) - 65
        )
    );
}

/**
 * The fiat figure as one string: minus first, then the sign the currency leads with, or
 * the digits and a trailing sign after a space. One assembler so the minus can never land
 * between a sign and its digits ("€-1.23").
 */
export function formatFiatParts(digits: string, meta: FiatMeta): string {
    const negative = digits.startsWith('-');
    const bare = negative ? digits.slice(1) : digits;
    // A no-break space: a trailing sign (kr, CA$) never wraps away from its digits.
    const figure = meta.symbolFirst ? `${meta.symbol}${bare}` : `${bare}\u00a0${meta.symbol}`;
    return negative ? `-${figure}` : figure;
}
